import type { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { obliterateQueue } from '../src/test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  sendPresignedRequest,
} from '../src/test/storage';
import {
  Video,
  VideoProcessingStatus,
} from '../src/videos/entities/video.entity';
import {
  type AuthenticatedUser,
  bodyOf,
  createAuthenticatedUser,
  createReadyVideo,
  createVideosE2eApp,
  type ErrorResponseBody,
  initiateVideo,
  videoFixture,
  type VideosE2eApp,
} from './videos-e2e.helpers';

interface DeliveryUrlBody {
  url: string;
  expiresAt: string;
}

describe('GET /videos/:slug/download (e2e)', () => {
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

  function getDownload(user: AuthenticatedUser, slug: string) {
    return request(ctx.app.getHttpServer())
      .get(`/videos/${slug}/download`)
      .set('Authorization', user.authorization);
  }

  // 1.1
  it('should return 200 with url and expiresAt', async () => {
    const video = await createReadyVideo(ctx, owner, s3);

    const res = await getDownload(owner, video.slug);

    expect(res.status).toBe(200);
    const body = bodyOf<DeliveryUrlBody>(res);
    expect(new URL(body.url).pathname).toContain(video.playback_key);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  // 1.2
  it('should deliver playback.mp4 as an attachment named {slug}.mp4', async () => {
    const video = await createReadyVideo(ctx, owner, s3);
    const { url } = bodyOf<DeliveryUrlBody>(
      await getDownload(owner, video.slug),
    );

    const res = await sendPresignedRequest(url);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${video.slug}.mp4"`,
    );
    expect(res.body.equals(videoFixture('h264-aac.mp4'))).toBe(true);
  });

  // 1.3
  it.each([
    VideoProcessingStatus.DRAFT,
    VideoProcessingStatus.PROCESSING,
    VideoProcessingStatus.FAILED,
  ])('should return 409 VIDEO_NOT_READY for a %s video', async (status) => {
    const { video } = await initiateVideo(ctx.app, owner);
    await ctx.dataSource
      .getRepository(Video)
      .update(video.id, { processing_status: status });

    const res = await getDownload(owner, video.slug);

    expect(res.status).toBe(409);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('VIDEO_NOT_READY');
  });

  // 1.4
  it('should return 404 VIDEO_NOT_FOUND for a video of another channel', async () => {
    const video = await createReadyVideo(ctx, owner, s3);
    const stranger = await createAuthenticatedUser(ctx.app);

    const res = await getDownload(stranger, video.slug);

    expect(res.status).toBe(404);
    expect(bodyOf<ErrorResponseBody>(res).error).toBe('VIDEO_NOT_FOUND');
  });
});
