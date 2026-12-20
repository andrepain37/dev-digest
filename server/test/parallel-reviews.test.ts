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
  const execute = () => executor.executeRuns('workspace', { number: 1 } as never, {} as never,
    ['slow', 'fast', 'cancel'].map((runId) => ({
      runId,
      agent: { name: runId, model: runId, provider: 'openai', repoIntel: false, systemPrompt: 'Review' } as never,
    })),
  );
  return { execute, runBus, completeStructured, repo };
}

it('runs agents concurrently and isolates a stalled provider and user cancellation', async () => {
  const { execute, runBus, completeStructured, repo } = setup();
  vi.mocked(loadDiff).mockResolvedValue(await new MockGitClient().diff());
  const done = execute();
  await vi.advanceTimersByTimeAsync(0);
  expect(loadDiff).toHaveBeenCalledOnce();
  expect(completeStructured).toHaveBeenCalledTimes(3);
  expect(repo.completeAgentRun).toHaveBeenCalledWith('fast', expect.objectContaining({ status: 'done' }));
  expect(runBus.buffer('slow').at(-1)?.data).toMatchObject({ timeoutMs: 180000 });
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
    status: 'failed', error: expect.stringContaining('timed out after 180s'),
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
