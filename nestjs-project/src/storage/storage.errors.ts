/**
 * Typed storage errors. They are infrastructure errors, not domain
 * exceptions: callers translate them into the video catalog exceptions.
 */
export abstract class StorageError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = this.constructor.name;
  }
}

/** `NoSuchUpload`: the multipart upload was aborted, completed or expired. */
export class MultipartUploadNotFoundError extends StorageError {
  constructor(cause?: unknown) {
    super('Multipart upload not found', { cause });
  }
}

/**
 * `InvalidPart` / `InvalidPartOrder` / `EntityTooSmall`: the parts list was
 * rejected (`EntityTooSmall` = a part other than the last is under 5 MiB).
 * Client error, not storage unavailability (TD-02 revision).
 */
export class InvalidMultipartPartsError extends StorageError {
  constructor(cause?: unknown) {
    super('Multipart upload parts are invalid', { cause });
  }
}

/** `NotFound` / `NoSuchKey`: the object does not exist. */
export class StorageObjectNotFoundError extends StorageError {
  constructor(cause?: unknown) {
    super('Storage object not found', { cause });
  }
}

/**
 * Network failure or any unexpected storage error. The original error is kept
 * in `cause` for logging only — it never reaches a client response.
 */
export class StorageUnavailableError extends StorageError {
  constructor(cause?: unknown) {
    super('Storage is unavailable', { cause });
  }
}

const ERROR_BY_SDK_NAME: Record<string, new (cause: unknown) => StorageError> =
  {
    NoSuchUpload: MultipartUploadNotFoundError,
    InvalidPart: InvalidMultipartPartsError,
    InvalidPartOrder: InvalidMultipartPartsError,
    EntityTooSmall: InvalidMultipartPartsError,
    NotFound: StorageObjectNotFoundError,
    NoSuchKey: StorageObjectNotFoundError,
  };

/** Maps an error thrown by the S3 SDK to a typed storage error. */
export function mapS3Error(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const name = (error as { name?: unknown } | null)?.name;
  const ErrorClass =
    typeof name === 'string' && Object.hasOwn(ERROR_BY_SDK_NAME, name)
      ? ERROR_BY_SDK_NAME[name]
      : StorageUnavailableError;
  return new ErrorClass(error);
}
