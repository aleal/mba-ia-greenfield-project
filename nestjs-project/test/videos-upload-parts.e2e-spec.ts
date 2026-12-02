import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { obliterateQueue } from '../src/test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  sendPresignedRequest,
  TEST_BUCKET,
  UNREACHABLE_S3_ENDPOINT,
} from '../src/test/storage';
import type { PartUrlsResponse } from '../src/videos/dto/part-urls-response.dto';
import type { UploadedPartsResponse } from '../src/videos/dto/uploaded-parts-response.dto';
import {
  Video,
  VideoProcessingErrorCode,
  VideoProcessingStatus,
} from '../src/videos/entities/video.entity';
import { VideoStateService } from '../src/videos/video-state.service';
import {
  type AuthenticatedUser,
  bodyOf,
  createAuthenticatedUser,
  createVideosE2eApp,
  type ErrorResponseBody,
  initiateVideo,
  type VideosE2eApp,
} from './videos-e2e.helpers';

describe('GET /videos/:slug/upload/parts (e2e)', () => {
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

  function listParts(slug: string) {
    return request(ctx.app.getHttpServer())
      .get(`/videos/${slug}/upload/parts`)
      .set('Authorization', owner.authorization);
  }

  async function draftRow(slug: string): Promise<Video> {
    return ctx.dataSource.getRepository(Video).findOneByOrFail({ slug });
  }

  /**
   * Gets the part URLs from `POST /videos/:slug/upload/part-urls` and PUTs the
   * bytes straight to storage (no API involved), as a client would. Returns
   * the ETag of each part.
   */
  async function putParts(
    video: Video,
    parts: { partNumber: number; body: Buffer }[],
  ): Promise<string[]> {
    const urlsRes = await request(ctx.app.getHttpServer())
      .post(`/videos/${video.slug}/upload/part-urls`)
      .set('Authorization', owner.authorization)
      .send({ partNumbers: parts.map((p) => p.partNumber) });
    expect(urlsRes.status).toBe(200);
    const presigned = bodyOf<PartUrlsResponse>(urlsRes);
    const etags: string[] = [];
    for (const [i, part] of parts.entries()) {
      const res = await sendPresignedRequest(presigned.parts[i].url, {
        method: 'PUT',
        body: part.body,
      });
      expect(res.status).toBe(200);
      etags.push(res.headers.etag as string);
    }
    return etags;
  }

  // 1.1
  it('should list the parts sent straight to storage', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    const row = await draftRow(video.slug);
    const etags = await putParts(row, [
      { partNumber: 1, body: Buffer.alloc(2048, 1) },
      { partNumber: 2, body: Buffer.alloc(1024, 2) },
    ]);

    const res = await listParts(video.slug);

    expect(res.status).toBe(200);
    expect(bodyOf<UploadedPartsResponse>(res).parts).toEqual([
      { partNumber: 1, etag: etags[0], sizeBytes: 2048 },
      { partNumber: 2, etag: etags[1], sizeBytes: 1024 },
    ]);
  });

  // 1.2
  it.each([
    [VideoProcessingStatus.PROCESSING, null],
    [VideoProcessingStatus.READY, null],
    [VideoProcessingStatus.FAILED, VideoProcessingErrorCode.PROCESSING_ERROR],
  ])(
    'should return 409 VIDEO_NOT_IN_UPLOAD for a %s video',
    async (status, errorCode) => {
      const { video } = await initiateVideo(ctx.app, owner);
      await ctx.dataSource
        .getRepository(Video)
        .update(
          { slug: video.slug },
          { processing_status: status, processing_error_code: errorCode },
        );

      const res = await listParts(video.slug);

      expect(res.status).toBe(409);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('VIDEO_NOT_IN_UPLOAD');
    },
  );

  // 1.3
  it('should return 410 UPLOAD_EXPIRED for an aborted multipart and keep the video draft', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    const row = await draftRow(video.slug);
    await s3.send(
      new AbortMultipartUploadCommand({
        Bucket: TEST_BUCKET,
        Key: row.original_key,
        UploadId: row.upload_id,
      }),
    );

    const res = await listParts(video.slug);

    expect(res.status).toBe(410);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('UPLOAD_EXPIRED');
    expect((await draftRow(video.slug)).processing_status).toBe(
      VideoProcessingStatus.DRAFT,
    );
  });

  // 1.4
  it('should return 409 VIDEO_NOT_IN_UPLOAD when the multipart was already completed in storage', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    const row = await draftRow(video.slug);
    const [etag] = await putParts(row, [
      { partNumber: 1, body: Buffer.alloc(1024, 1) },
    ]);
    await s3.send(
      new CompleteMultipartUploadCommand({
        Bucket: TEST_BUCKET,
        Key: row.original_key,
        UploadId: row.upload_id,
        MultipartUpload: { Parts: [{ PartNumber: 1, ETag: etag }] },
      }),
    );

    const res = await listParts(video.slug);

    expect(res.status).toBe(409);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('VIDEO_NOT_IN_UPLOAD');
  });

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

    it('should return 503 STORAGE_UNAVAILABLE and keep the video draft', async () => {
      // The draft is created on the healthy app (the down app cannot open a
      // multipart); the listing then runs on the app whose storage is down.
      const { video } = await initiateVideo(ctx.app, owner);

      const res = await request(downCtx.app.getHttpServer())
        .get(`/videos/${video.slug}/upload/parts`)
        .set('Authorization', owner.authorization);

      expect(res.status).toBe(503);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('STORAGE_UNAVAILABLE');
      const row = await ctx.app.get(VideoStateService).findById(video.id);
      expect(row?.processing_status).toBe(VideoProcessingStatus.DRAFT);
    }, 30000);
  });
});
