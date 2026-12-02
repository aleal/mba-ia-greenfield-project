import type { S3Client } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { videoProcessingJobId } from '../src/queue/video-processing.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { obliterateQueue } from '../src/test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
} from '../src/test/storage';
import type { VideoResponse } from '../src/videos/dto/video-response.dto';
import {
  Video,
  type VideoProcessingErrorCode,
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

function reprocess(
  app: INestApplication<App>,
  user: AuthenticatedUser,
  slug: string,
) {
  return request(app.getHttpServer())
    .post(`/videos/${slug}/reprocess`)
    .set('Authorization', user.authorization);
}

describe('POST /videos/:slug/reprocess (e2e)', () => {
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

  /**
   * A video of `user` created through `POST /videos`, then moved to the
   * requested state directly in the row (the worker is out of this suite).
   */
  async function videoIn(
    state: {
      status: VideoProcessingStatus;
      errorCode?: VideoProcessingErrorCode;
      attempt?: number;
    },
    user: AuthenticatedUser = owner,
    app: INestApplication<App> = ctx.app,
  ): Promise<Video> {
    const { video } = await initiateVideo(app, user);
    const repo = ctx.dataSource.getRepository(Video);
    await repo.update(video.id, {
      processing_status: state.status,
      processing_error_code: state.errorCode ?? null,
      processing_attempt: state.attempt ?? 0,
    });
    return repo.findOneByOrFail({ id: video.id });
  }

  const reprocessable = {
    status: VideoProcessingStatus.FAILED,
    errorCode: 'PROCESSING_ERROR',
    attempt: 1,
  } as const;

  async function rowOf(id: string): Promise<Video> {
    return ctx.dataSource.getRepository(Video).findOneByOrFail({ id });
  }

  // 1.1
  it('should return 202 processing without processingErrorCode and enqueue {videoId}-2', async () => {
    const video = await videoIn(reprocessable);

    const res = await reprocess(ctx.app, owner, video.slug);

    expect(res.status).toBe(202);
    const body = bodyOf<VideoResponse>(res);
    expect(body.processingStatus).toBe('processing');
    expect(body).not.toHaveProperty('processingErrorCode');
    const job = await ctx.queue.getJob(videoProcessingJobId(video.id, 2));
    expect(job?.data).toEqual({ videoId: video.id, attempt: 2 });
  });

  // 1.2
  it.each([
    { status: VideoProcessingStatus.DRAFT },
    { status: VideoProcessingStatus.PROCESSING, attempt: 1 },
    { status: VideoProcessingStatus.READY, attempt: 1 },
    {
      status: VideoProcessingStatus.FAILED,
      errorCode: 'INVALID_CONTENT' as const,
    },
    {
      status: VideoProcessingStatus.FAILED,
      errorCode: 'INVALID_SIZE' as const,
    },
    {
      status: VideoProcessingStatus.FAILED,
      errorCode: 'UNSUPPORTED_FORMAT' as const,
      attempt: 1,
    },
    {
      status: VideoProcessingStatus.FAILED,
      errorCode: 'NO_VIDEO_STREAM' as const,
      attempt: 1,
    },
  ])(
    'should return 409 VIDEO_NOT_REPROCESSABLE and leave the row unchanged for $status $errorCode',
    async (state) => {
      const video = await videoIn(state);

      const res = await reprocess(ctx.app, owner, video.slug);

      expect(res.status).toBe(409);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe(
        'VIDEO_NOT_REPROCESSABLE',
      );
      expect(await rowOf(video.id)).toEqual(video);
      expect(await ctx.queue.getJobs()).toHaveLength(0);
    },
  );

  // 1.3
  it('should let one of two concurrent reprocess calls win and the other get 409', async () => {
    const video = await videoIn(reprocessable);

    const responses = await Promise.all([
      reprocess(ctx.app, owner, video.slug),
      reprocess(ctx.app, owner, video.slug),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([202, 409]);
    const loser = responses.find((r) => r.status === 409)!;
    expect(bodyOf<ErrorResponseBody>(loser).error).toBe(
      'VIDEO_NOT_REPROCESSABLE',
    );
    expect((await ctx.queue.getJobs()).map((j) => j.id)).toEqual([
      videoProcessingJobId(video.id, 2),
    ]);
  });

  // 1.4
  it('should return 503 QUEUE_UNAVAILABLE with Redis down and stay reprocessable once Redis is back', async () => {
    // Infrastructure failure: the application's queue connection points at
    // an address with nothing listening (real network error).
    const redisDown = await createVideosE2eApp({ redisUnreachable: true });
    let video: Video;
    try {
      const user = await createAuthenticatedUser(redisDown.app);
      video = await videoIn(reprocessable, user, redisDown.app);

      const res = await reprocess(redisDown.app, user, video.slug);

      expect(res.status).toBe(503);
      expect(bodyOf<ErrorResponseBody>(res).error).toBe('QUEUE_UNAVAILABLE');
      expect(await rowOf(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: 'PROCESSING_ERROR',
        // The attempt consumed by the failed enqueue is not reverted.
        processing_attempt: 2,
      });

      // Redis back: the healthy app (same database) reprocesses the video.
      const retry = await reprocess(ctx.app, user, video.slug);

      expect(retry.status).toBe(202);
      expect((await ctx.queue.getJobs()).map((j) => j.id)).toEqual([
        videoProcessingJobId(video.id, 3),
      ]);
    } finally {
      await redisDown.close();
    }
  }, 30000);

  // 1.5
  it('should return 404 VIDEO_NOT_FOUND for a video of another channel', async () => {
    const video = await videoIn(reprocessable);
    const stranger = await createAuthenticatedUser(ctx.app);

    const res = await reprocess(ctx.app, stranger, video.slug);

    expect(res.status).toBe(404);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('VIDEO_NOT_FOUND');
    expect(await rowOf(video.id)).toEqual(video);
  });
});
