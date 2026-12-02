import {
  AbortMultipartUploadCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearTestBucket,
  createStorageTestingModule,
  createTestS3Client,
  ensureTestBucket,
  TEST_BUCKET,
  UNREACHABLE_S3_ENDPOINT,
} from '../test/storage';
import { OUTPUT_UPLOAD } from './storage.constants';
import {
  InvalidMultipartPartsError,
  MultipartUploadNotFoundError,
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from './storage.errors';
import { StorageService } from './storage.service';

const FIXTURES_DIR = join(__dirname, '../../test/fixtures/video');

const MiB = 1024 * 1024;

describe('StorageService (integration)', () => {
  let s3: S3Client;
  let module: TestingModule;
  let service: StorageService;

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    module = await createStorageTestingModule();
    service = module.get(StorageService);
  });

  afterAll(async () => {
    await clearTestBucket(s3);
    await module.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await clearTestBucket(s3);
  });

  function newKey(): string {
    return `videos/${randomUUID()}/original`;
  }

  async function uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<string> {
    const output = await s3.send(
      new UploadPartCommand({
        Bucket: TEST_BUCKET,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        Body: body,
      }),
    );
    return output.ETag as string;
  }

  it('should list the uploaded parts with partNumber, etag and sizeBytes', async () => {
    const key = newKey();
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    const etag1 = await uploadPart(key, uploadId, 1, Buffer.alloc(5 * MiB, 1));
    const etag2 = await uploadPart(key, uploadId, 2, Buffer.alloc(1234, 2));

    const parts = await service.listParts(key, uploadId);

    expect(parts).toEqual([
      { partNumber: 1, etag: etag1, sizeBytes: 5 * MiB },
      { partNumber: 2, etag: etag2, sizeBytes: 1234 },
    ]);
  });

  it('should aggregate every ListParts page when parts exceed one page', async () => {
    const key = newKey();
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    for (let partNumber = 1; partNumber <= 5; partNumber++) {
      await uploadPart(key, uploadId, partNumber, Buffer.alloc(16, partNumber));
    }

    const parts = await service.listParts(key, uploadId, 2);

    expect(parts.map((p) => p.partNumber)).toEqual([1, 2, 3, 4, 5]);
  });

  it('should assemble the object at the requested key on complete', async () => {
    const key = newKey();
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    const etag1 = await uploadPart(key, uploadId, 1, Buffer.alloc(5 * MiB, 1));
    const etag2 = await uploadPart(key, uploadId, 2, Buffer.alloc(100, 2));

    await service.completeMultipartUpload(key, uploadId, [
      { partNumber: 1, etag: etag1 },
      { partNumber: 2, etag: etag2 },
    ]);

    const head = await s3.send(
      new HeadObjectCommand({ Bucket: TEST_BUCKET, Key: key }),
    );
    expect(head.ContentLength).toBe(5 * MiB + 100);
    expect(head.ContentType).toBe('video/mp4');
  });

  it('should succeed on probeUpload while the upload exists', async () => {
    const key = newKey();
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');

    await expect(service.probeUpload(key, uploadId)).resolves.toBeUndefined();
  });

  describe('on an aborted upload', () => {
    let key: string;
    let uploadId: string;
    let etag: string;

    beforeEach(async () => {
      key = newKey();
      uploadId = await service.createMultipartUpload(key, 'video/mp4');
      etag = await uploadPart(key, uploadId, 1, Buffer.alloc(16, 1));
      await s3.send(
        new AbortMultipartUploadCommand({
          Bucket: TEST_BUCKET,
          Key: key,
          UploadId: uploadId,
        }),
      );
    });

    it('should fail listParts with MultipartUploadNotFoundError', async () => {
      await expect(service.listParts(key, uploadId)).rejects.toBeInstanceOf(
        MultipartUploadNotFoundError,
      );
    });

    it('should fail probeUpload with MultipartUploadNotFoundError', async () => {
      await expect(service.probeUpload(key, uploadId)).rejects.toBeInstanceOf(
        MultipartUploadNotFoundError,
      );
    });

    it('should fail completeMultipartUpload with MultipartUploadNotFoundError', async () => {
      await expect(
        service.completeMultipartUpload(key, uploadId, [
          { partNumber: 1, etag },
        ]),
      ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
    });
  });

  it('should fail completeMultipartUpload with InvalidMultipartPartsError on a wrong etag', async () => {
    const key = newKey();
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    await uploadPart(key, uploadId, 1, Buffer.alloc(16, 1));

    await expect(
      service.completeMultipartUpload(key, uploadId, [
        { partNumber: 1, etag: '"00000000000000000000000000000000"' },
      ]),
    ).rejects.toBeInstanceOf(InvalidMultipartPartsError);
  });

  describe('object operations', () => {
    async function putFixture(key: string, fixture: string): Promise<Buffer> {
      const body = await readFile(join(FIXTURES_DIR, fixture));
      await s3.send(
        new PutObjectCommand({ Bucket: TEST_BUCKET, Key: key, Body: body }),
      );
      return body;
    }

    it('should return the size of an existing object on headObject', async () => {
      const key = newKey();
      const body = await putFixture(key, 'h264-aac.mp4');

      await expect(service.headObject(key)).resolves.toEqual({
        sizeBytes: body.length,
      });
    });

    it('should fail headObject with StorageObjectNotFoundError on a missing key', async () => {
      await expect(service.headObject(newKey())).rejects.toBeInstanceOf(
        StorageObjectNotFoundError,
      );
    });

    it('should return exactly the first 4096 bytes on readRange(key, 0, 4095)', async () => {
      const key = newKey();
      const body = await putFixture(key, 'h264-aac.mp4');

      const head = await service.readRange(key, 0, 4095);

      expect(head.length).toBe(4096);
      expect(head.equals(body.subarray(0, 4096))).toBe(true);
    });

    it('should remove the object on deleteObject', async () => {
      const key = newKey();
      await putFixture(key, 'image.jpg');

      await service.deleteObject(key);

      await expect(service.headObject(key)).rejects.toBeInstanceOf(
        StorageObjectNotFoundError,
      );
    });

    describe('uploadFile', () => {
      let scratchDir: string;

      beforeAll(async () => {
        scratchDir = await mkdtemp(join(tmpdir(), 'storage-upload-'));
      });

      afterAll(async () => {
        await rm(scratchDir, { recursive: true, force: true });
      });

      it('should upload a file larger than one 64 MiB part with the requested size and Content-Type', async () => {
        const key = newKey().replace('original', 'playback.mp4');
        const size = OUTPUT_UPLOAD.PART_SIZE_BYTES + 3 * MiB;
        const filePath = join(scratchDir, 'playback.mp4');
        await writeFile(filePath, Buffer.alloc(size, 7));

        await service.uploadFile(key, filePath, 'video/mp4');

        const head = await s3.send(
          new HeadObjectCommand({ Bucket: TEST_BUCKET, Key: key }),
        );
        expect(head.ContentLength).toBe(size);
        expect(head.ContentType).toBe('video/mp4');
      }, 60000);

      it('should upload the thumbnail as image/jpeg', async () => {
        const key = newKey().replace('original', 'thumbnail.jpg');
        const filePath = join(FIXTURES_DIR, 'image.jpg');

        await service.uploadFile(key, filePath, 'image/jpeg');

        const head = await s3.send(
          new HeadObjectCommand({ Bucket: TEST_BUCKET, Key: key }),
        );
        expect(head.ContentType).toBe('image/jpeg');
        expect(head.ContentLength).toBe((await readFile(filePath)).length);
      });
    });
  });

  describe('with the internal endpoint unreachable', () => {
    // Infrastructure failure simulated by pointing the internal client at an
    // unreachable address — a real network error, no application mocks.
    let unreachableClient: S3Client;
    let unreachableModule: TestingModule;
    let unreachableService: StorageService;

    beforeAll(async () => {
      unreachableClient = createTestS3Client(UNREACHABLE_S3_ENDPOINT);
      unreachableModule = await createStorageTestingModule(unreachableClient);
      unreachableService = unreachableModule.get(StorageService);
    });

    afterAll(async () => {
      await unreachableModule.close();
    });

    it.each([
      [
        'createMultipartUpload',
        (s: StorageService) => s.createMultipartUpload('k', 'video/mp4'),
      ],
      ['listParts', (s: StorageService) => s.listParts('k', 'upload-id')],
      ['probeUpload', (s: StorageService) => s.probeUpload('k', 'upload-id')],
      [
        'completeMultipartUpload',
        (s: StorageService) =>
          s.completeMultipartUpload('k', 'upload-id', [
            { partNumber: 1, etag: '"etag"' },
          ]),
      ],
      ['headObject', (s: StorageService) => s.headObject('k')],
      ['readRange', (s: StorageService) => s.readRange('k', 0, 4095)],
      ['deleteObject', (s: StorageService) => s.deleteObject('k')],
      [
        'uploadFile',
        (s: StorageService) =>
          s.uploadFile('k', join(FIXTURES_DIR, 'image.jpg'), 'image/jpeg'),
      ],
    ])(
      'should fail %s with StorageUnavailableError',
      async (_name, operation) => {
        const error = await operation(unreachableService).catch(
          (e: unknown) => e,
        );

        expect(error).toBeInstanceOf(StorageUnavailableError);
        expect((error as Error).cause).toBeDefined();
      },
      30000,
    );
  });
});
