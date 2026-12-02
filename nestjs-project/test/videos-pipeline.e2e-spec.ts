import type { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import storageConfig from '../src/config/storage.config';
import workerConfig from '../src/config/worker.config';
import { consumerRedisConnection } from '../src/queue/redis-connection';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/video-processing.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  obliterateQueue,
  TEST_QUEUE_PREFIX,
  testRedisConnection,
} from '../src/test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  sendPresignedRequest,
  TEST_BUCKET,
} from '../src/test/storage';
import type { DeliveryUrlResponse } from '../src/videos/dto/delivery-url-response.dto';
import type { InitiateVideoResponse } from '../src/videos/dto/initiate-video-response.dto';
import type { PartUrlsResponse } from '../src/videos/dto/part-urls-response.dto';
import type { VideoResponse } from '../src/videos/dto/video-response.dto';
import { WorkerModule } from '../src/worker/worker.module';
import {
  type AuthenticatedUser,
  bodyOf,
  createAuthenticatedUser,
  createVideosE2eApp,
  type ErrorResponseBody,
  videoFixture,
  type VideosE2eApp,
} from './videos-e2e.helpers';

/** Upper bound for the worker to take a 2 s fixture to `ready`. */
const READY_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 250;

/**
 * The worker's `WorkerModule` in the test process: same test bucket, its own
 * scratch directory and a consumer on the per-run test queue prefix (the
 * `@nestjs/bullmq` consumer takes the connection and prefix of the queue).
 */
async function startWorker(scratchDir: string): Promise<{
  module: TestingModule;
  close: () => Promise<void>;
}> {
  const consumerQueue = new Queue(VIDEO_PROCESSING_QUEUE, {
    connection: consumerRedisConnection(testRedisConnection()),
    prefix: TEST_QUEUE_PREFIX,
  });
  const module = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(storageConfig.KEY)
    .useValue({ ...storageConfig(), bucket: TEST_BUCKET })
    .overrideProvider(workerConfig.KEY)
    .useValue({ ...workerConfig(), scratchDir })
    .overrideProvider(getQueueToken(VIDEO_PROCESSING_QUEUE))
    .useValue(consumerQueue)
    .compile();
  await module.init();
  return {
    module,
    close: async () => {
      await module.close();
      await consumerQueue.close();
    },
  };
}

describe('Video pipeline: upload → processing → streaming and download (e2e)', () => {
  let ctx: VideosE2eApp;
  let worker: Awaited<ReturnType<typeof startWorker>>;
  let s3: S3Client;
  let scratchDir: string;
  let owner: AuthenticatedUser;
  /** Size of every request body sent to the API (never the file bytes). */
  let apiBodySizes: number[];

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    scratchDir = await mkdtemp(join(tmpdir(), 'pipeline-scratch-'));
    ctx = await createVideosE2eApp();
    worker = await startWorker(scratchDir);
  }, 60000);

  afterAll(async () => {
    await worker.close();
    await clearTestBucket(s3);
    await cleanAllTables(ctx.dataSource);
    await obliterateQueue(ctx.queue);
    await ctx.close();
    s3.destroy();
    await rm(scratchDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    await clearTestBucket(s3);
    await obliterateQueue(ctx.queue);
    ctx.throttlerStorage.storage.clear();
    owner = await createAuthenticatedUser(ctx.app);
    apiBodySizes = [];
  });

  function server(): ReturnType<INestApplication<App>['getHttpServer']> {
    return ctx.app.getHttpServer();
  }

  async function apiPost(path: string, body: object) {
    apiBodySizes.push(Buffer.byteLength(JSON.stringify(body)));
    return request(server())
      .post(path)
      .set('Authorization', owner.authorization)
      .send(body);
  }

  async function apiGet(path: string) {
    return request(server())
      .get(path)
      .set('Authorization', owner.authorization);
  }

  /** initiate → part URL → PUT straight to MinIO → complete. */
  async function uploadAndComplete(
    file: Buffer,
    title = 'Meu vídeo',
  ): Promise<{ slug: string; complete: request.Response }> {
    const initiate = await apiPost('/videos', {
      title,
      fileName: 'video.mp4',
      contentType: 'video/mp4',
      sizeBytes: file.length,
    });
    expect(initiate.status).toBe(201);
    const { video, upload } = bodyOf<InitiateVideoResponse>(initiate);
    expect(upload.totalParts).toBe(1);

    const urls = await apiPost(`/videos/${video.slug}/upload/part-urls`, {
      partNumbers: [1],
    });
    expect(urls.status).toBe(200);
    const [part] = bodyOf<PartUrlsResponse>(urls).parts;
    // The part goes to the storage origin, never to the API.
    expect(new URL(part.url).origin).toBe(
      new URL(storageConfig().publicEndpoint).origin,
    );
    const put = await sendPresignedRequest(part.url, {
      method: 'PUT',
      body: file,
    });
    expect(put.status).toBe(200);

    const complete = await apiPost(`/videos/${video.slug}/upload/complete`, {
      parts: [{ partNumber: 1, etag: put.headers.etag as string }],
    });
    return { slug: video.slug, complete };
  }

  async function waitUntilSettled(slug: string): Promise<VideoResponse> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    for (;;) {
      const res = await apiGet(`/videos/${slug}`);
      const video = bodyOf<VideoResponse>(res);
      if (video.processingStatus !== 'processing') return video;
      if (Date.now() > deadline) {
        throw new Error(`video ${slug} still processing after the timeout`);
      }
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
  }

  it('should upload straight to the storage, process it and deliver streaming and download URLs', async () => {
    const file = videoFixture('h264-aac.mp4');

    const { slug, complete } = await uploadAndComplete(file);

    expect(complete.status).toBe(202);
    expect(bodyOf<VideoResponse>(complete).processingStatus).toBe('processing');

    const ready = await waitUntilSettled(slug);
    expect(ready).toMatchObject({
      processingStatus: 'ready',
      width: 320,
      height: 180,
      videoCodec: 'h264',
    });
    expect(ready.durationSeconds).toBeCloseTo(2, 1);

    const playback = await apiGet(`/videos/${slug}/playback`);
    expect(playback.status).toBe(200);
    const ranged = await sendPresignedRequest(
      bodyOf<DeliveryUrlResponse>(playback).url,
      { method: 'GET', headers: { Range: 'bytes=0-1023' } },
    );
    expect(ranged.status).toBe(206);
    expect(ranged.body.length).toBe(1024);

    const download = await apiGet(`/videos/${slug}/download`);
    expect(download.status).toBe(200);
    const file200 = await sendPresignedRequest(
      bodyOf<DeliveryUrlResponse>(download).url,
      { method: 'GET' },
    );
    expect(file200.status).toBe(200);
    expect(file200.headers['content-disposition']).toBe(
      `attachment; filename="${slug}.mp4"`,
    );
    expect(file200.body.length).toBeGreaterThan(0);

    // No API request carried the file: every body is a small JSON document.
    expect(Math.max(...apiBodySizes)).toBeLessThan(1024);
    expect(file.length).toBeGreaterThan(10 * 1024);
  }, 60000);

  it('should give two consecutive initiates different slugs, each resolving only its own video', async () => {
    const first = await apiPost('/videos', {
      title: 'Primeiro',
      fileName: 'a.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1000,
    });
    const second = await apiPost('/videos', {
      title: 'Segundo',
      fileName: 'b.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1000,
    });
    const a = bodyOf<InitiateVideoResponse>(first).video;
    const b = bodyOf<InitiateVideoResponse>(second).video;

    expect(a.slug).not.toBe(b.slug);
    const resA = bodyOf<VideoResponse>(await apiGet(`/videos/${a.slug}`));
    const resB = bodyOf<VideoResponse>(await apiGet(`/videos/${b.slug}`));
    expect(resA).toMatchObject({ id: a.id, title: 'Primeiro' });
    expect(resB).toMatchObject({ id: b.id, title: 'Segundo' });
  });

  it('should reject not-video.pdf at the complete with 422 INVALID_CONTENT and enqueue no job', async () => {
    const { slug, complete } = await uploadAndComplete(
      videoFixture('not-video.pdf'),
    );

    expect(complete.status).toBe(422);
    expect(bodyOf<ErrorResponseBody>(complete).error).toBe('INVALID_CONTENT');
    const status = bodyOf<VideoResponse>(await apiGet(`/videos/${slug}`));
    expect(status).toMatchObject({
      processingStatus: 'failed',
      processingErrorCode: 'INVALID_CONTENT',
    });
    expect(await ctx.queue.getJobs()).toHaveLength(0);
  });
});
