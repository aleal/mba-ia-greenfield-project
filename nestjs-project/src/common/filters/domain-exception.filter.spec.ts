import { ArgumentsHost } from '@nestjs/common';
import { DomainExceptionFilter } from './domain-exception.filter';
import {
  EmailAlreadyExistsException,
  EmailNotConfirmedException,
  InvalidCredentialsException,
  InvalidTokenException,
  TokenExpiredException,
  TokenReuseDetectedException,
} from '../exceptions/domain.exception';
import type { DomainException } from '../exceptions/domain.exception';
import {
  PartNumberOutOfRangeException,
  InvalidContentException,
  InvalidSizeException,
  InvalidUploadPartsException,
  QueueUnavailableException,
  StorageUnavailableException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotInUploadException,
  VideoNotReadyException,
  VideoNotReprocessableException,
} from '../../videos/exceptions/video.exceptions';

describe('DomainExceptionFilter', () => {
  let filter: DomainExceptionFilter;
  let mockJson: jest.Mock;
  let mockStatus: jest.Mock;
  let mockHost: ArgumentsHost;

  beforeEach(() => {
    filter = new DomainExceptionFilter();
    mockJson = jest.fn();
    mockStatus = jest.fn().mockReturnValue({ json: mockJson });

    mockHost = {
      switchToHttp: () => ({
        getResponse: () => ({ status: mockStatus }),
        getRequest: () => ({ url: '/test', method: 'POST' }),
      }),
      getArgs: () => [],
      getArgByIndex: () => null,
      switchToRpc: () => ({}),
      switchToWs: () => ({}),
      getType: () => 'http',
    } as unknown as ArgumentsHost;
  });

  it('maps PartNumberOutOfRangeException to 400 VALIDATION_ERROR with the message as a list', () => {
    filter.catch(new PartNumberOutOfRangeException(3), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(400);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 400,
      error: 'VALIDATION_ERROR',
      message: ['partNumbers must be at most 3 (totalParts of the video)'],
    });
  });

  it('maps EmailAlreadyExistsException to 409 with EMAIL_ALREADY_EXISTS', () => {
    filter.catch(new EmailAlreadyExistsException(), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(409);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 409,
      error: 'EMAIL_ALREADY_EXISTS',
      message: 'Email is already registered',
    });
  });

  it('maps InvalidCredentialsException to 401 with INVALID_CREDENTIALS', () => {
    filter.catch(new InvalidCredentialsException(), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(401);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 401,
      error: 'INVALID_CREDENTIALS',
      message: expect.any(String) as string,
    });
  });

  it('maps EmailNotConfirmedException to 403 with EMAIL_NOT_CONFIRMED', () => {
    filter.catch(new EmailNotConfirmedException(), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(403);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 403,
      error: 'EMAIL_NOT_CONFIRMED',
      message: expect.any(String) as string,
    });
  });

  it('maps InvalidTokenException to 401 with INVALID_TOKEN', () => {
    filter.catch(new InvalidTokenException(), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(401);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 401,
      error: 'INVALID_TOKEN',
      message: expect.any(String) as string,
    });
  });

  it('maps TokenExpiredException to 401 with TOKEN_EXPIRED', () => {
    filter.catch(new TokenExpiredException(), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(401);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 401,
      error: 'TOKEN_EXPIRED',
      message: expect.any(String) as string,
    });
  });

  it('maps TokenReuseDetectedException to 401 with TOKEN_REUSE_DETECTED', () => {
    filter.catch(new TokenReuseDetectedException(), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(401);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 401,
      error: 'TOKEN_REUSE_DETECTED',
      message: expect.any(String) as string,
    });
  });

  describe('video catalog exceptions', () => {
    it.each<[string, number, string, () => DomainException]>([
      [
        'VideoNotFoundException',
        404,
        'VIDEO_NOT_FOUND',
        () => new VideoNotFoundException(),
      ],
      [
        'VideoNotInUploadException',
        409,
        'VIDEO_NOT_IN_UPLOAD',
        () => new VideoNotInUploadException(),
      ],
      [
        'UploadExpiredException',
        410,
        'UPLOAD_EXPIRED',
        () => new UploadExpiredException(),
      ],
      [
        'InvalidUploadPartsException',
        400,
        'INVALID_UPLOAD_PARTS',
        () => new InvalidUploadPartsException(),
      ],
      [
        'InvalidSizeException',
        422,
        'INVALID_SIZE',
        () => new InvalidSizeException(),
      ],
      [
        'InvalidContentException',
        422,
        'INVALID_CONTENT',
        () => new InvalidContentException(),
      ],
      [
        'VideoNotReprocessableException',
        409,
        'VIDEO_NOT_REPROCESSABLE',
        () => new VideoNotReprocessableException(),
      ],
      [
        'VideoNotReadyException',
        409,
        'VIDEO_NOT_READY',
        () => new VideoNotReadyException(),
      ],
      [
        'QueueUnavailableException',
        503,
        'QUEUE_UNAVAILABLE',
        () => new QueueUnavailableException(),
      ],
      [
        'StorageUnavailableException',
        503,
        'STORAGE_UNAVAILABLE',
        () => new StorageUnavailableException(),
      ],
    ])('maps %s to %i with %s', (_name, status, errorCode, build) => {
      filter.catch(build(), mockHost);

      expect(mockStatus).toHaveBeenCalledWith(status);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: status,
        error: errorCode,
        message: expect.any(String) as string,
      });
    });

    it.each<[string, () => DomainException]>([
      ['StorageUnavailableException', () => new StorageUnavailableException()],
      ['QueueUnavailableException', () => new QueueUnavailableException()],
    ])(
      'keeps the %s message generic (no infrastructure detail)',
      (_name, build) => {
        filter.catch(build(), mockHost);

        const [[body]] = mockJson.mock.calls as [[{ message: string }]];
        expect(body.message).not.toMatch(
          /minio|redis|s3|bucket|videos\/|:\d{2,5}|ECONNREFUSED|ENOTFOUND|Error/i,
        );
        expect(body.message).not.toContain(
          process.env.S3_BUCKET ?? 'streamtube-videos',
        );
      },
    );
  });
});
