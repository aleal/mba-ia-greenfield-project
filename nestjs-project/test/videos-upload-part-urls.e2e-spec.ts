import { AbortMultipartUploadCommand, type S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { obliterateQueue } from '../src/test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  sendPresignedRequest,
  TEST_BUCKET,
} from '../src/test/storage';
import type { PartUrlsResponse } from '../src/videos/dto/part-urls-response.dto';
import type { UploadedPartsResponse } from '../src/videos/dto/uploaded-parts-response.dto';
import {
  Video,
  VideoProcessingStatus,
} from '../src/videos/entities/video.entity';
import {
  type AuthenticatedUser,
  bodyOf,
  createAuthenticatedUser,
  createVideosE2eApp,
  type ErrorResponseBody,
  initiateVideo,
  type VideosE2eApp,
} from './videos-e2e.helpers';

const UPLOAD_PART_URL_TTL_SECONDS = Number(
  process.env.UPLOAD_PART_URL_TTL_SECONDS ?? 3600,
);

describe('POST /videos/:slug/upload/part-urls (e2e)', () => {
  let ctx: VideosE2eApp;
  let s3: S3Client;
  let owner: AuthenticatedUser;

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    ctx = await createVideosE2eApp();
  });

  afterAll(async () => {
    await clearTestBucket(s3);
    await cleanAllTables(ctx.dataSource);
    await ctx.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    await clearTestBucket(s3);
    await obliterateQueue(ctx.queue);
    ctx.throttlerStorage.storage.clear();
    owner = await createAuthenticatedUser(ctx.app);
  });

  function requestPartUrls(slug: string, body: object) {
    return request(ctx.app.getHttpServer())
      .post(`/videos/${slug}/upload/part-urls`)
      .set('Authorization', owner.authorization)
      .send(body);
  }

  // 1.1 — the default initiate body declares 134217729 bytes → totalParts 3
  it('should return the URLs of the requested parts and expiresAt at now + TTL', async () => {
    const { video, upload } = await initiateVideo(ctx.app, owner);
    expect(upload.totalParts).toBeGreaterThanOrEqual(2);

    const before = Date.now();
    const res = await requestPartUrls(video.slug, { partNumbers: [1, 2] });
    const after = Date.now();

    expect(res.status).toBe(200);
    const body = bodyOf<PartUrlsResponse>(res);
    expect(body.parts.map((p) => p.partNumber)).toEqual([1, 2]);
    for (const part of body.parts) expect(typeof part.url).toBe('string');
    const expiresAt = new Date(body.expiresAt).getTime();
    const ttlMs = UPLOAD_PART_URL_TTL_SECONDS * 1000;
    // Signing date has 1 s resolution in the URL; allow that slack.
    expect(expiresAt).toBeGreaterThanOrEqual(before + ttlMs - 1000);
    expect(expiresAt).toBeLessThanOrEqual(after + ttlMs + 1000);
  });

  // 1.2
  it('should accept a PUT on the URL straight to storage and list the part afterwards', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    const urls = bodyOf<PartUrlsResponse>(
      await requestPartUrls(video.slug, { partNumbers: [1] }),
    );

    const put = await sendPresignedRequest(urls.parts[0].url, {
      method: 'PUT',
      body: Buffer.alloc(4096, 1),
    });
    expect(put.status).toBe(200);

    const listed = await request(ctx.app.getHttpServer())
      .get(`/videos/${video.slug}/upload/parts`)
      .set('Authorization', owner.authorization);
    expect(listed.status).toBe(200);
    expect(bodyOf<UploadedPartsResponse>(listed).parts).toEqual([
      { partNumber: 1, etag: put.headers.etag, sizeBytes: 4096 },
    ]);
  });

  // 1.3
  it('should reject invalid partNumbers with 400 VALIDATION_ERROR', async () => {
    const { video } = await initiateVideo(ctx.app, owner);

    for (const partNumbers of [
      Array.from({ length: 101 }, (_, i) => i + 1),
      [1, 1],
      [0],
      [4], // above totalParts (3)
    ]) {
      const res = await requestPartUrls(video.slug, { partNumbers });
      expect(res.status).toBe(400);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('VALIDATION_ERROR');
      // Same envelope for ValidationPipe rejections and the domain exception
      // raised for a part number above totalParts.
      expect(Array.isArray(bodyOf<ErrorResponseBody>(res).message)).toBe(true);
    }
  });

  // 1.4
  it('should return 410 UPLOAD_EXPIRED without URLs for an aborted multipart', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    const row = await ctx.dataSource
      .getRepository(Video)
      .findOneByOrFail({ slug: video.slug });
    await s3.send(
      new AbortMultipartUploadCommand({
        Bucket: TEST_BUCKET,
        Key: row.original_key,
        UploadId: row.upload_id,
      }),
    );

    const res = await requestPartUrls(video.slug, { partNumbers: [1] });

    expect(res.status).toBe(410);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('UPLOAD_EXPIRED');
    expect(res.body).not.toHaveProperty('parts');
    expect(JSON.stringify(res.body)).not.toContain('http');
  });

  // 1.5
  it('should return 409 VIDEO_NOT_IN_UPLOAD for a video out of draft', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    await ctx.dataSource
      .getRepository(Video)
      .update(
        { slug: video.slug },
        { processing_status: VideoProcessingStatus.PROCESSING },
      );

    const res = await requestPartUrls(video.slug, { partNumbers: [1] });

    expect(res.status).toBe(409);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('VIDEO_NOT_IN_UPLOAD');
  });
});
