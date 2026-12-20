/** Bound an operation, allowing streaming callers to disarm or restart the deadline.
 * Racing also releases the runner if a provider ignores the abort signal. */
export async function withDeadline<T>(
  label: string,
  ms: number,
  work: (signal: AbortSignal, setWaiting: (waiting: boolean) => void) => Promise<T>,
  parent?: AbortSignal,
): Promise<T> {
  parent?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(parent?.reason);
  parent?.addEventListener('abort', abort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  const setWaiting = (waiting: boolean) => {
    clearTimeout(timer);
    if (!waiting || closed || controller.signal.aborted) return;
    timer = setTimeout(() => {
      controller.abort(new Error(`${label} timed out after ${ms / 1000}s`));
    }, ms);
  };
  setWaiting(true);
  const { signal } = controller;
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  try {
    return await Promise.race([stopped, work(signal, setWaiting)]);
  } finally {
    closed = true;
    clearTimeout(timer);
    parent?.removeEventListener('abort', abort);
  }
}
