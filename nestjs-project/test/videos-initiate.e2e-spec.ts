import type { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import {
  Video,
  VideoProcessingStatus,
} from '../src/videos/entities/video.entity';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { obliterateQueue } from '../src/test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  UNREACHABLE_S3_ENDPOINT,
} from '../src/test/storage';
import type { InitiateVideoResponse } from '../src/videos/dto/initiate-video-response.dto';
import {
  type AuthenticatedUser,
  bodyOf,
  createAuthenticatedUser,
  createVideosE2eApp,
  type ErrorResponseBody,
  openMultipartUploads,
  type VideosE2eApp,
} from './videos-e2e.helpers';

const VALID_BODY = {
  title: 'Meu vídeo',
  fileName: 'a.mp4',
  contentType: 'video/mp4',
  sizeBytes: 134217729,
};

describe('POST /videos (e2e)', () => {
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

  function initiate(body: object, authorization = owner.authorization) {
    return request(ctx.app.getHttpServer())
      .post('/videos')
      .set('Authorization', authorization)
      .send(body);
  }

  // 1.1
  it('should create a draft and open a multipart session without exposing the uploadId', async () => {
    const res = await initiate(VALID_BODY);

    expect(res.status).toBe(201);
    const body = bodyOf<InitiateVideoResponse>(res);
    expect(body.video.processingStatus).toBe('draft');
    expect(body.video.slug).toHaveLength(11);
    expect(body.upload).toEqual({ partSizeBytes: 67108864, totalParts: 3 });
    expect(JSON.stringify(res.body)).not.toContain('uploadId');

    const row = await ctx.dataSource
      .getRepository(Video)
      .findOneByOrFail({ slug: body.video.slug });
    expect(row).toMatchObject({
      processing_status: VideoProcessingStatus.DRAFT,
      declared_size_bytes: 134217729,
      size_bytes: null,
      original_key: `videos/${row.id}/original`,
      channel_id: owner.channelId,
    });
    expect(await openMultipartUploads(s3, row.original_key)).toEqual([
      row.upload_id,
    ]);
  });

  // 1.2
  it('should enforce the 1..10737418240 sizeBytes range', async () => {
    const tooBig = await initiate({ ...VALID_BODY, sizeBytes: 10737418241 });
    expect(tooBig.status).toBe(400);
    expect(bodyOf<ErrorResponseBody>(tooBig).error).toBe('VALIDATION_ERROR');

    const zero = await initiate({ ...VALID_BODY, sizeBytes: 0 });
    expect(zero.status).toBe(400);
    expect(bodyOf<ErrorResponseBody>(zero).error).toBe('VALIDATION_ERROR');

    const max = await initiate({ ...VALID_BODY, sizeBytes: 10737418240 });
    expect(max.status).toBe(201);
  });

  // 1.3
  it('should reject a disallowed content type, extension or a 101-character title', async () => {
    for (const body of [
      { ...VALID_BODY, contentType: 'video/x-m4v' },
      { ...VALID_BODY, fileName: 'a.m4v' },
      { ...VALID_BODY, title: 'x'.repeat(101) },
    ]) {
      const res = await initiate(body);
      expect(res.status).toBe(400);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('VALIDATION_ERROR');
    }
    expect(await ctx.dataSource.getRepository(Video).count()).toBe(0);
  });

  // 1.4
  it('should accept an extension that does not match the content type', async () => {
    const res = await initiate({
      ...VALID_BODY,
      fileName: 'a.mov',
      contentType: 'video/mp4',
    });

    expect(res.status).toBe(201);
  });

  // 1.6
  it('should return 401 without a token', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/videos')
      .send(VALID_BODY);

    expect(res.status).toBe(401);
  });

  // 1.7
  it('should allow 120 requests per 60 s on /videos and reject the 121st with 429', async () => {
    // Invalid bodies: the throttler guard counts the request before the
    // validation pipe, without opening multipart sessions in storage.
    const statuses: number[] = [];
    for (let i = 0; i < 120; i++) {
      statuses.push((await initiate({})).status);
    }

    expect(statuses.slice(0, 11)).not.toContain(429);
    expect(statuses).not.toContain(429);
    expect((await initiate({})).status).toBe(429);
  }, 60000);

  // 1.5
  describe('with the storage unreachable', () => {
    let downCtx: VideosE2eApp;

    beforeAll(async () => {
      downCtx = await createVideosE2eApp({
        internalS3Client: createTestS3Client(UNREACHABLE_S3_ENDPOINT),
      });
    });

    afterAll(async () => {
      await downCtx.close();
    });

    it('should return 503 STORAGE_UNAVAILABLE and create no video', async () => {
      const user = await createAuthenticatedUser(downCtx.app);

      const res = await request(downCtx.app.getHttpServer())
        .post('/videos')
        .set('Authorization', user.authorization)
        .send(VALID_BODY);

      expect(res.status).toBe(503);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('STORAGE_UNAVAILABLE');
      expect(await ctx.dataSource.getRepository(Video).count()).toBe(0);
    }, 30000);
  });
});
