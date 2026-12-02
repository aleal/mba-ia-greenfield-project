import { DomainException } from '../../common/exceptions/domain.exception';

// Messages are client-facing: no host, bucket, key or SDK detail — those go
// to the log only.

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

/**
 * Request validation that depends on the stored video (part number above
 * the video's `totalParts`), so the `ValidationPipe` cannot catch it. Answered
 * with the same `400 VALIDATION_ERROR` envelope (`message` as a list).
 */
export class PartNumberOutOfRangeException extends DomainException {
  constructor(totalParts: number) {
    super(
      'VALIDATION_ERROR',
      400,
      `partNumbers must be at most ${totalParts} (totalParts of the video)`,
    );
  }

  override get responseMessage(): string[] {
    return [this.message];
  }
}

export class VideoNotInUploadException extends DomainException {
  constructor() {
    super('VIDEO_NOT_IN_UPLOAD', 409, 'Video is not accepting uploads');
  }
}

export class UploadExpiredException extends DomainException {
  constructor() {
    super('UPLOAD_EXPIRED', 410, 'Upload session has expired');
  }
}

export class InvalidUploadPartsException extends DomainException {
  constructor() {
    super(
      'INVALID_UPLOAD_PARTS',
      400,
      'Uploaded parts do not match the upload session',
    );
  }
}

export class InvalidSizeException extends DomainException {
  constructor() {
    super(
      'INVALID_SIZE',
      422,
      'Uploaded file size is invalid or does not match the declared size',
    );
  }
}

export class InvalidContentException extends DomainException {
  constructor() {
    super('INVALID_CONTENT', 422, 'Uploaded file is not a supported video');
  }
}

export class VideoNotReprocessableException extends DomainException {
  constructor() {
    super('VIDEO_NOT_REPROCESSABLE', 409, 'Video cannot be reprocessed');
  }
}

export class VideoNotReadyException extends DomainException {
  constructor() {
    super('VIDEO_NOT_READY', 409, 'Video is not ready');
  }
}

export class QueueUnavailableException extends DomainException {
  constructor() {
    super(
      'QUEUE_UNAVAILABLE',
      503,
      'Video processing is temporarily unavailable, please try again later',
    );
  }
}

export class StorageUnavailableException extends DomainException {
  constructor() {
    super(
      'STORAGE_UNAVAILABLE',
      503,
      'Storage is temporarily unavailable, please try again later',
    );
  }
}
