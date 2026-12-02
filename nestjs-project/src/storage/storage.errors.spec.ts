import {
  InvalidMultipartPartsError,
  mapS3Error,
  MultipartUploadNotFoundError,
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from './storage.errors';

function sdkError(name: string): Error {
  const error = new Error(`${name} from S3`);
  error.name = name;
  return Object.assign(error, { $metadata: { httpStatusCode: 400 } });
}

describe('mapS3Error', () => {
  it.each([
    ['NoSuchUpload', MultipartUploadNotFoundError],
    ['InvalidPart', InvalidMultipartPartsError],
    ['InvalidPartOrder', InvalidMultipartPartsError],
    ['EntityTooSmall', InvalidMultipartPartsError],
    ['NotFound', StorageObjectNotFoundError],
    ['NoSuchKey', StorageObjectNotFoundError],
  ])('should map the SDK error %s to %p', (name, ErrorClass) => {
    const original = sdkError(name);

    const mapped = mapS3Error(original);

    expect(mapped).toBeInstanceOf(ErrorClass);
    expect(mapped.cause).toBe(original);
  });

  it('should map an unknown SDK error to StorageUnavailableError', () => {
    const original = sdkError('AccessDenied');

    const mapped = mapS3Error(original);

    expect(mapped).toBeInstanceOf(StorageUnavailableError);
    expect(mapped.cause).toBe(original);
  });

  it('should map a network failure to StorageUnavailableError keeping the cause', () => {
    const original = Object.assign(new Error('getaddrinfo ENOTFOUND minio'), {
      code: 'ENOTFOUND',
    });

    const mapped = mapS3Error(original);

    expect(mapped).toBeInstanceOf(StorageUnavailableError);
    expect(mapped.cause).toBe(original);
    expect(mapped.message).not.toContain('minio');
  });

  it.each([null, undefined, 'boom', 42])(
    'should map a non-error value (%p) to StorageUnavailableError',
    (value) => {
      expect(mapS3Error(value)).toBeInstanceOf(StorageUnavailableError);
    },
  );

  it('should not treat inherited Object properties as SDK error names', () => {
    expect(mapS3Error(sdkError('constructor'))).toBeInstanceOf(
      StorageUnavailableError,
    );
  });

  it('should return an already-typed storage error unchanged', () => {
    const typed = new MultipartUploadNotFoundError();

    expect(mapS3Error(typed)).toBe(typed);
  });
});
