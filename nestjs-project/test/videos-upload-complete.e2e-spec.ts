import { HeadObjectCommand, NotFound, type S3Client } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import { videoProcessingJobId } from '../src/queue/video-processing.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { obliterateQueue } from '../src/test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  createTestS3ClientUnreachableFor,
  ensureTestBucket,
  sendPresignedRequest,
  TEST_BUCKET,
} from '../src/test/storage';
import type { PartUrlsResponse } from '../src/videos/dto/part-urls-response.dto';
import type { VideoResponse } from '../src/videos/dto/video-response.dto';
import { UPLOAD_PART_SIZE_BYTES } from '../src/videos/videos.constants';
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

const FIXTURES_DIR = join(__dirname, 'fixtures', 'video');
const fixture = (name: string): Buffer =>
  readFileSync(join(FIXTURES_DIR, name));

const QUEUE_ENQUEUE_TIMEOUT_MS = Number(
  process.env.QUEUE_ENQUEUE_TIMEOUT_MS ?? 5000,
);
/** Upper bound for the storage round-trips of the complete (MinIO local). */
const STORAGE_LATENCY_BUDGET_MS = 2000;

interface UploadedDraft {
  slug: string;
  id: string;
  parts: { partNumber: number; etag: string }[];
}

/**
 * Initiates a draft, gets the URL of part 1 through the API and PUTs `file`
 * straight to storage (single part — the fixtures are below 5 MiB).
 */
async function uploadDraft(
  app: INestApplication<App>,
  user: AuthenticatedUser,
  file: Buffer,
  declaredSizeBytes = file.length,
): Promise<UploadedDraft> {
  const { video } = await initiateVideo(app, user, {
    title: 'Meu vídeo',
    fileName: 'a.mp4',
    contentType: 'video/mp4',
    sizeBytes: declaredSizeBytes,
  });
  const urls = await request(app.getHttpServer())
    .post(`/videos/${video.slug}/upload/part-urls`)
    .set('Authorization', user.authorization)
    .send({ partNumbers: [1] });
  const { parts } = bodyOf<PartUrlsResponse>(urls);
  const put = await sendPresignedRequest(parts[0].url, {
    method: 'PUT',
    body: file,
  });
  if (put.status !== 200) throw new Error(`part PUT failed: ${put.status}`);
  return {
    slug: video.slug,
    id: video.id,
    parts: [{ partNumber: 1, etag: put.headers.etag as string }],
  };
}

function complete(
  app: INestApplication<App>,
  user: AuthenticatedUser,
  slug: string,
  body: object,
) {
  return request(app.getHttpServer())
    .post(`/videos/${slug}/upload/complete`)
    .set('Authorization', user.authorization)
    .send(body);
}

describe('POST /videos/:slug/upload/complete (e2e)', () => {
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
    await obliterateQueue(ctx.queue);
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

  async function rowOf(id: string): Promise<Video> {
    return ctx.dataSource.getRepository(Video).findOneByOrFail({ id });
  }

  async function originalExists(id: string): Promise<boolean> {
    const row = await rowOf(id);
    try {
      await s3.send(
        new HeadObjectCommand({ Bucket: TEST_BUCKET, Key: row.original_key }),
      );
      return true;
    } catch (err) {
      if (err instanceof NotFound) return false;
      throw err;
    }
  }

  // 1.1
  it('should return 202 processing and enqueue the job {videoId}-1', async () => {
    const draft = await uploadDraft(ctx.app, owner, fixture('h264-aac.mp4'));

    const res = await complete(ctx.app, owner, draft.slug, {
      parts: draft.parts,
    });

    expect(res.status).toBe(202);
    expect(bodyOf<VideoResponse>(res).processingStatus).toBe('processing');
    const job = await ctx.queue.getJob(videoProcessingJobId(draft.id, 1));
    expect(job?.data).toEqual({ videoId: draft.id, attempt: 1 });
  });

  // 1.2
  it('should return 422 INVALID_CONTENT, fail the video, delete the original and enqueue nothing', async () => {
    const draft = await uploadDraft(ctx.app, owner, fixture('not-video.pdf'));

    const res = await complete(ctx.app, owner, draft.slug, {
      parts: draft.parts,
    });

    expect(res.status).toBe(422);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('INVALID_CONTENT');
    expect(await rowOf(draft.id)).toMatchObject({
      processing_status: VideoProcessingStatus.FAILED,
      processing_error_code: 'INVALID_CONTENT',
    });
    expect(await originalExists(draft.id)).toBe(false);
    expect(await ctx.queue.getJobs()).toHaveLength(0);
  });

  // 1.3
  it('should return 422 INVALID_SIZE when the real size differs from the declared size', async () => {
    const file = fixture('h264-aac.mp4');
    const draft = await uploadDraft(ctx.app, owner, file, file.length + 1000);

    const res = await complete(ctx.app, owner, draft.slug, {
      parts: draft.parts,
    });

    expect(res.status).toBe(422);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('INVALID_SIZE');
    expect(await rowOf(draft.id)).toMatchObject({
      processing_status: VideoProcessingStatus.FAILED,
      processing_error_code: 'INVALID_SIZE',
      size_bytes: file.length,
    });
  });

  // 1.4
  it('should keep the 422 when the DeleteObject of the rejection fails', async () => {
    // Infrastructure failure: only DeleteObject goes to an unreachable
    // address (real network error); every other S3 call reaches MinIO.
    const deleteDown = await createVideosE2eApp({
      internalS3Client: createTestS3ClientUnreachableFor('DeleteObjectCommand'),
    });
    try {
      const user = await createAuthenticatedUser(deleteDown.app);
      const draft = await uploadDraft(
        deleteDown.app,
        user,
        fixture('not-video.pdf'),
      );

      const res = await complete(deleteDown.app, user, draft.slug, {
        parts: draft.parts,
      });

      expect(res.status).toBe(422);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('INVALID_CONTENT');
      expect(await rowOf(draft.id)).toMatchObject({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: 'INVALID_CONTENT',
      });
      // The delete really failed: the original is left orphaned.
      expect(await originalExists(draft.id)).toBe(true);
    } finally {
      await deleteDown.close();
    }
  }, 30000);

  // 1.5
  it('should let one of two concurrent completes win and the other get 409', async () => {
    const draft = await uploadDraft(ctx.app, owner, fixture('h264-aac.mp4'));
    const body = { parts: draft.parts };

    const responses = await Promise.all([
      complete(ctx.app, owner, draft.slug, body),
      complete(ctx.app, owner, draft.slug, body),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([202, 409]);
    const loser = responses.find((r) => r.status === 409)!;
    expect(bodyOf<ErrorResponseBody>(loser).error).toBe('VIDEO_NOT_IN_UPLOAD');
    const jobs = await ctx.queue.getJobs();
    expect(jobs.map((j) => j.id)).toEqual([videoProcessingJobId(draft.id, 1)]);
  });

  // 1.6
  it('should return 409 VIDEO_NOT_IN_UPLOAD when the complete is repeated after a 202', async () => {
    const draft = await uploadDraft(ctx.app, owner, fixture('h264-aac.mp4'));
    const body = { parts: draft.parts };
    expect((await complete(ctx.app, owner, draft.slug, body)).status).toBe(202);

    const res = await complete(ctx.app, owner, draft.slug, body);

    expect(res.status).toBe(409);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('VIDEO_NOT_IN_UPLOAD');
  });

  // 1.7
  it('should return 503 QUEUE_UNAVAILABLE with Redis down, compensate and keep the original', async () => {
    // Infrastructure failure: the application's queue connection points at
    // an address with nothing listening (real network error).
    const redisDown = await createVideosE2eApp({ redisUnreachable: true });
    try {
      const user = await createAuthenticatedUser(redisDown.app);
      const draft = await uploadDraft(
        redisDown.app,
        user,
        fixture('h264-aac.mp4'),
      );

      const startedAt = Date.now();
      const res = await complete(redisDown.app, user, draft.slug, {
        parts: draft.parts,
      });
      const elapsedMs = Date.now() - startedAt;

      expect(res.status).toBe(503);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('QUEUE_UNAVAILABLE');
      expect(elapsedMs).toBeLessThan(
        QUEUE_ENQUEUE_TIMEOUT_MS + STORAGE_LATENCY_BUDGET_MS,
      );
      expect(await rowOf(draft.id)).toMatchObject({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: 'PROCESSING_ERROR',
        processing_attempt: 1,
      });
      expect(await originalExists(draft.id)).toBe(true);
    } finally {
      await redisDown.close();
    }
  }, 30000);

  // TD-02 revision (EntityTooSmall): a part other than the last below 5 MiB
  // is rejected by the real storage on CompleteMultipartUpload.
  it('should return 400 INVALID_UPLOAD_PARTS when a non-last part is too small and keep the draft', async () => {
    const tinyPart = Buffer.alloc(1024, 1);
    const { video } = await initiateVideo(ctx.app, owner, {
      title: 'Meu vídeo',
      fileName: 'a.mp4',
      contentType: 'video/mp4',
      sizeBytes: UPLOAD_PART_SIZE_BYTES + tinyPart.length,
    });
    const urls = await request(ctx.app.getHttpServer())
      .post(`/videos/${video.slug}/upload/part-urls`)
      .set('Authorization', owner.authorization)
      .send({ partNumbers: [1, 2] });
    const parts: { partNumber: number; etag: string }[] = [];
    for (const part of bodyOf<PartUrlsResponse>(urls).parts) {
      const put = await sendPresignedRequest(part.url, {
        method: 'PUT',
        body: tinyPart,
      });
      expect(put.status).toBe(200);
      parts.push({
        partNumber: part.partNumber,
        etag: put.headers.etag as string,
      });
    }

    const res = await complete(ctx.app, owner, video.slug, { parts });

    expect(res.status).toBe(400);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('INVALID_UPLOAD_PARTS');
    expect(await rowOf(video.id)).toMatchObject({
      processing_status: VideoProcessingStatus.DRAFT,
      size_bytes: null,
    });
    expect(await ctx.queue.getJobs()).toHaveLength(0);
  });

  // 1.8
  it('should return 400 VALIDATION_ERROR for an empty parts list', async () => {
    const { video } = await initiateVideo(ctx.app, owner);

    const res = await complete(ctx.app, owner, video.slug, { parts: [] });

    expect(res.status).toBe(400);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('VALIDATION_ERROR');
  });
});
