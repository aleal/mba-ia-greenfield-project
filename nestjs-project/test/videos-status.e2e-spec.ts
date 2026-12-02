import type { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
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
  VideoProcessingErrorCode,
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

const METADATA_KEYS = [
  'durationSeconds',
  'width',
  'height',
  'videoCodec',
  'audioCodec',
  'containerFormat',
  'bitRate',
  'sizeBytes',
];

describe('GET /videos/:slug (e2e)', () => {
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

  function getStatus(slug: string, user: AuthenticatedUser = owner) {
    return request(ctx.app.getHttpServer())
      .get(`/videos/${slug}`)
      .set('Authorization', user.authorization);
  }

  async function updateVideo(slug: string, fields: Partial<Video>) {
    await ctx.dataSource.getRepository(Video).update({ slug }, fields);
  }

  // 1.1
  it('should return the base fields of a draft without error code or metadata', async () => {
    const { video } = await initiateVideo(ctx.app, owner);

    const res = await getStatus(video.slug);

    expect(res.status).toBe(200);
    const body = bodyOf<VideoResponse>(res);
    expect(body).toEqual({
      id: video.id,
      slug: video.slug,
      title: 'Meu vídeo',
      processingStatus: 'draft',
      createdAt: expect.any(String) as string,
      updatedAt: expect.any(String) as string,
    });
    expect(body).not.toHaveProperty('processingErrorCode');
    for (const key of METADATA_KEYS) expect(body).not.toHaveProperty(key);
  });

  // 1.2
  it('should return the ready metadata with audioCodec null for a video without audio', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    await updateVideo(video.slug, {
      processing_status: VideoProcessingStatus.READY,
      processing_attempt: 1,
      size_bytes: 134217729,
      duration_seconds: 2,
      width: 320,
      height: 180,
      video_codec: 'h264',
      audio_codec: null,
      container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
      bit_rate: 250000,
      playback_key: `videos/${video.id}/playback.mp4`,
      thumbnail_key: `videos/${video.id}/thumbnail.jpg`,
    });

    const res = await getStatus(video.slug);

    expect(res.status).toBe(200);
    expect(bodyOf<VideoResponse>(res)).toMatchObject({
      processingStatus: 'ready',
      durationSeconds: 2,
      width: 320,
      height: 180,
      videoCodec: 'h264',
      audioCodec: null,
      containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
      bitRate: 250000,
      sizeBytes: 134217729,
    });
  });

  // 1.3
  it('should return the error code and no metadata for a failed video', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    await updateVideo(video.slug, {
      processing_status: VideoProcessingStatus.FAILED,
      processing_error_code: VideoProcessingErrorCode.INVALID_CONTENT,
      size_bytes: 134217729,
    });

    const res = await getStatus(video.slug);

    expect(res.status).toBe(200);
    const body = bodyOf<VideoResponse>(res);
    expect(body.processingErrorCode).toBe('INVALID_CONTENT');
    for (const key of METADATA_KEYS) expect(body).not.toHaveProperty(key);
  });

  // 1.4
  it('should answer a video of another channel exactly like a missing slug', async () => {
    const { video } = await initiateVideo(ctx.app, owner);
    const stranger = await createAuthenticatedUser(ctx.app);

    const foreign = await getStatus(video.slug, stranger);
    const missing = await getStatus('missingSlug');

    expect(foreign.status).toBe(404);
    expect(bodyOf<ErrorResponseBody>(foreign).error).toBe('VIDEO_NOT_FOUND');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(foreign.body);
  });
});
