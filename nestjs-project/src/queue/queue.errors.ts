/**
 * The job could not be added (Redis unreachable, connection error or
 * `QUEUE_ENQUEUE_TIMEOUT_MS` exceeded). The caller compensates the state
 * change; the original error is kept in `cause` for logging only.
 */
export class EnqueueFailedError extends Error {
  constructor(cause: unknown) {
    super('Failed to enqueue the job', { cause });
    this.name = 'EnqueueFailedError';
  }
}
