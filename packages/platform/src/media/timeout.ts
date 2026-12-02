/**
 * The processing deadline (`FEAT-015`, `NFR-017`, `C-094`).
 *
 * A decode, transcode or scan that outlives the configured processing timeout is abandoned: the
 * abort signal lets a child process be killed, and the caller receives a typed failure rather than a
 * late success. The timer is always cleared, so a fast item does not keep the process alive.
 *
 * @module media/timeout
 */

/** The work did not finish inside the configured processing timeout. */
export class ProcessingTimeoutError extends Error {
  constructor() {
    super('the processing deadline passed');
    this.name = 'ProcessingTimeoutError';
  }
}

/**
 * Run work under a deadline.
 *
 * @param work - The operation, which receives an abort signal to stop a child process.
 * @param timeoutMs - The deadline in milliseconds.
 * @returns The work's result, or a rejected {@link ProcessingTimeoutError}.
 */
export async function withProcessingTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProcessingTimeoutError());
    }, timeoutMs);
  });

  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
