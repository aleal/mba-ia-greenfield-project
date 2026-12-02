import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import storageConfig from '../config/storage.config';
import workerConfig from '../config/worker.config';
import {
  clearTestBucket,
  createStorageTestingModule,
  createTestS3Client,
  ensureTestBucket,
  sendPresignedRequest,
  TEST_BUCKET,
} from '../test/storage';
import { StoragePresignerService } from './storage-presigner.service';
import { StorageService } from './storage.service';

const FIXTURES_DIR = join(__dirname, '../../test/fixtures/video');

/** `X-Amz-Expires` of a presigned URL, in seconds. */
function signedTtl(url: string): number {
  return Number(new URL(url).searchParams.get('X-Amz-Expires'));
}

/** Asserts `expiresAt` is `ttl` seconds after the signing moment. */
function expectExpiresAt(
  expiresAt: Date,
  ttlSeconds: number,
  signedBetween: [number, number],
): void {
  const [before, after] = signedBetween;
  expect(expiresAt.getTime()).toBeGreaterThanOrEqual(
    before + ttlSeconds * 1000,
  );
  expect(expiresAt.getTime()).toBeLessThanOrEqual(after + ttlSeconds * 1000);
}

describe('StoragePresignerService (integration)', () => {
  let s3: S3Client;
  let module: TestingModule;
  let presigner: StoragePresignerService;
  let storage: StorageService;
  const publicHost = new URL(process.env.S3_PUBLIC_ENDPOINT as string).host;
  const internalHost = new URL(process.env.S3_ENDPOINT as string).host;

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    module = await createStorageTestingModule();
    presigner = module.get(StoragePresignerService);
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await clearTestBucket(s3);
    await module.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await clearTestBucket(s3);
  });

  function videoKey(name: string): string {
    return `videos/${randomUUID()}/${name}`;
  }

  async function putFixture(key: string, fixture: string): Promise<Buffer> {
    const body = await readFile(join(FIXTURES_DIR, fixture));
    await s3.send(
      new PutObjectCommand({ Bucket: TEST_BUCKET, Key: key, Body: body }),
    );
    return body;
  }

  describe('presignUploadParts', () => {
    it('should sign part URLs for the public host that accept the PUT and return an ETag', async () => {
      const key = videoKey('original');
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      const { parts } = await presigner.presignUploadParts(
        key,
        uploadId,
        [1, 2],
      );

      expect(parts.map((p) => p.partNumber)).toEqual([1, 2]);
      for (const part of parts) {
        expect(new URL(part.url).host).toBe(publicHost);
      }
      const response = await sendPresignedRequest(parts[0].url, {
        method: 'PUT',
        body: Buffer.alloc(1024, 1),
      });
      expect(response.status).toBe(200);
      expect(response.headers.etag).toEqual(expect.any(String));
      await expect(storage.listParts(key, uploadId)).resolves.toEqual([
        { partNumber: 1, etag: response.headers.etag, sizeBytes: 1024 },
      ]);
    });

    it('should expire the part URLs UPLOAD_PART_URL_TTL_SECONDS after signing', async () => {
      const ttl = storageConfig().uploadPartUrlTtlSeconds;
      const key = videoKey('original');
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      const before = Date.now();
      const { parts, expiresAt } = await presigner.presignUploadParts(
        key,
        uploadId,
        [1],
      );
      const after = Date.now();

      expect(signedTtl(parts[0].url)).toBe(ttl);
      expectExpiresAt(expiresAt, ttl, [before, after]);
    });
  });

  describe('presignDelivery', () => {
    it('should return 206 Partial Content for a ranged GET on the streaming URL', async () => {
      const key = videoKey('playback.mp4');
      const body = await putFixture(key, 'h264-aac.mp4');

      const { url } = await presigner.presignDelivery(key);
      const response = await sendPresignedRequest(url, {
        headers: { range: 'bytes=0-1023' },
      });

      expect(new URL(url).host).toBe(publicHost);
      expect(response.status).toBe(206);
      expect(response.body.equals(body.subarray(0, 1024))).toBe(true);
    });

    it('should force a download with the slug filename on the download URL', async () => {
      const key = videoKey('playback.mp4');
      await putFixture(key, 'h264-aac.mp4');

      const { url } = await presigner.presignDelivery(key, {
        downloadFilename: 'aBcD3fGh1jK.mp4',
      });
      const response = await sendPresignedRequest(url);

      expect(response.status).toBe(200);
      expect(response.headers['content-disposition']).toBe(
        'attachment; filename="aBcD3fGh1jK.mp4"',
      );
    });

    it('should expire the delivery URL DELIVERY_URL_TTL_SECONDS after signing', async () => {
      const ttl = storageConfig().deliveryUrlTtlSeconds;
      const key = videoKey('playback.mp4');

      const before = Date.now();
      const { url, expiresAt } = await presigner.presignDelivery(key);
      const after = Date.now();

      expect(signedTtl(url)).toBe(ttl);
      expectExpiresAt(expiresAt, ttl, [before, after]);
    });
  });

  describe('presignInternalRead', () => {
    it('should sign for the internal host and be readable from inside the container without Host adjustment', async () => {
      const key = videoKey('original');
      const body = await putFixture(key, 'h264-aac.mp4');

      const { url } = await presigner.presignInternalRead(key);
      const response = await fetch(url);

      expect(new URL(url).host).toBe(internalHost);
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(body)).toBe(true);
    });

    it('should expire the internal URL WORKER_INPUT_URL_TTL_SECONDS after signing', async () => {
      const ttl = workerConfig().inputUrlTtlSeconds;

      const { url } = await presigner.presignInternalRead(videoKey('original'));

      expect(signedTtl(url)).toBe(ttl);
    });
  });
});
