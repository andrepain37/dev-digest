import { afterEach, expect, it, vi } from 'vitest';
import { MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { RunBus } from '../src/platform/sse.js';
import { ReviewRunExecutor } from '../src/modules/reviews/run-executor.js';
import { loadDiff } from '../src/modules/reviews/diff-loader.js';
import type { StructuredRequest } from '@devdigest/shared';

vi.mock('../src/modules/reviews/diff-loader.js', () => ({ loadDiff: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

function setup() {
  vi.useFakeTimers();
  const runBus = new RunBus();
  const mock = new MockLLMProvider('openai', {
    structured: { verdict: 'approve', summary: 'Looks good.', score: 100, findings: [] },
  });
  const completeStructured = vi.fn((req: StructuredRequest<unknown>) =>
    req.model === 'fast' ? mock.completeStructured(req) : new Promise<never>(() => {}),
  );
  const repo = {
    insertReview: vi.fn().mockResolvedValue({ id: 'review' }),
    insertFindings: vi.fn().mockResolvedValue([]),
    markReviewed: vi.fn(),
    completeAgentRun: vi.fn().mockResolvedValue(undefined),
    saveRunTrace: vi.fn().mockResolvedValue(undefined),
  };
  const executor = new ReviewRunExecutor(
    { runBus, llm: async () => ({ completeStructured }) } as never, repo as never, {} as never,
  );
  const execute = (ids = ['slow', 'fast', 'cancel']) => executor.executeRuns(
    'workspace', { number: 1 } as never, {} as never,
    ids.map((runId) => ({
      runId,
      agent: { name: runId, model: runId, provider: 'openai', repoIntel: false, systemPrompt: 'Review' } as never,
    })),
  );
  return { execute, executor, runBus, completeStructured, repo };
}

it('runs agents concurrently and isolates a stalled provider and user cancellation', async () => {
  const { execute, runBus, completeStructured, repo } = setup();
  vi.mocked(loadDiff).mockResolvedValue(await new MockGitClient().diff());
  const done = execute();
  await vi.advanceTimersByTimeAsync(0);
  expect(loadDiff).toHaveBeenCalledOnce();
  expect(completeStructured).toHaveBeenCalledTimes(3);
  expect(repo.completeAgentRun).toHaveBeenCalledWith('fast', expect.objectContaining({ status: 'done' }));
  expect(runBus.buffer('slow').at(-1)?.data).toMatchObject({ timeoutMs: 90000 });
  runBus.cancel('cancel');
  runBus.complete('cancel');
  await vi.advanceTimersByTimeAsync(0);
  expect(completeStructured.mock.calls[2][0].signal?.aborted).toBe(true);
  expect(repo.completeAgentRun).toHaveBeenCalledWith('cancel', expect.objectContaining({ status: 'cancelled' }));
  expect(runBus.isComplete('slow')).toBe(false);
  await vi.advanceTimersByTimeAsync(180000);
  await done;
  expect(completeStructured.mock.calls[0][0].signal?.aborted).toBe(true);
  expect(repo.completeAgentRun).toHaveBeenCalledWith('slow', expect.objectContaining({
    status: 'failed', error: expect.stringContaining('timed out after 90s'),
  }));
  expect(repo.insertReview).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds the shared diff fetch and closes every stream on timeout', async () => {
  const { execute, runBus, completeStructured, repo } = setup();
  vi.mocked(loadDiff).mockReturnValue(new Promise(() => {}));
  const done = execute();
  await vi.advanceTimersByTimeAsync(90000);
  await done;
  expect(completeStructured).not.toHaveBeenCalled();
  expect(repo.completeAgentRun).toHaveBeenCalledTimes(3);
  for (const id of ['slow', 'fast', 'cancel']) expect(runBus.isComplete(id)).toBe(true);
});

it('shares four slots across batches, skips cancelled waiters and advances after failure', async () => {
  const { execute, executor, runBus, completeStructured, repo } = setup();
  vi.mocked(loadDiff).mockResolvedValue(await new MockGitClient().diff());
  let fail!: (error: Error) => void;
  completeStructured.mockImplementationOnce(() => new Promise<never>((_, reject) => { fail = reject; }));

  const first = execute(['bad', 'two', 'three']);
  await vi.advanceTimersByTimeAsync(0);
  const second = execute(['four', 'skip', 'fast']);
  await vi.advanceTimersByTimeAsync(0);
  expect(completeStructured).toHaveBeenCalledTimes(4);
  expect(executor.isQueued('four')).toBe(false);
  expect(executor.isQueued('skip')).toBe(true);
  expect(executor.isQueued('fast')).toBe(true);

  runBus.cancel('skip');
  runBus.complete('skip');
  fail(new Error('Provider unavailable'));
  await vi.advanceTimersByTimeAsync(0);
  expect(repo.completeAgentRun).toHaveBeenCalledWith('bad', expect.objectContaining({
    status: 'failed', error: 'Provider unavailable',
  }));
  expect(completeStructured.mock.calls.map(([req]) => req.model)).toEqual(['bad', 'two', 'three', 'four', 'fast']);
  expect(executor.isQueued('fast')).toBe(false);
  expect(repo.completeAgentRun).toHaveBeenCalledWith('fast', expect.objectContaining({ status: 'done' }));
  expect(runBus.isComplete('two')).toBe(false);

  await vi.advanceTimersByTimeAsync(180000);
  await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
  expect(repo.insertReview).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('allows long generation, keeps cancellation live and re-arms the first-output timer for retries', async () => {
  const { execute, runBus, completeStructured, repo } = setup();
  vi.mocked(loadDiff).mockResolvedValue(await new MockGitClient().diff());
  const done = execute(['long', 'retry', 'silent']);
  await vi.advanceTimersByTimeAsync(89000);
  const [[long], [retry], [silent]] = completeStructured.mock.calls;
  long.onProgress?.('output');
  retry.onProgress?.('output');
  await vi.advanceTimersByTimeAsync(1000);
  expect(silent.signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(181000);
  expect(long.signal?.aborted).toBe(false);
  expect(runBus.buffer('long').at(-1)?.data).toMatchObject({ warnAfterMs: 180000 });
  runBus.cancel('long');
  retry.onProgress?.('retry');
  await vi.advanceTimersByTimeAsync(90000);
  await done;
  expect(repo.completeAgentRun).toHaveBeenCalledWith('long', expect.objectContaining({ status: 'cancelled' }));
  expect(retry.signal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('persists a valid response arriving more than three minutes after first output', async () => {
  const { execute, completeStructured, repo } = setup();
  vi.mocked(loadDiff).mockResolvedValue(await new MockGitClient().diff());
  const mock = new MockLLMProvider('openai', {
    structured: { verdict: 'approve', summary: 'Finished.', score: 100, findings: [] },
  });
  completeStructured.mockImplementationOnce(async (req) => {
    await new Promise((resolve) => setTimeout(resolve, 50000));
    req.onProgress?.('output');
    await new Promise((resolve) => setTimeout(resolve, 210000));
    return mock.completeStructured(req);
  });
  const done = execute(['late']);
  await vi.advanceTimersByTimeAsync(260000);
  await done;
  expect(repo.completeAgentRun).toHaveBeenCalledWith('late', expect.objectContaining({ status: 'done' }));
  expect(repo.insertReview).toHaveBeenCalledOnce();
});
