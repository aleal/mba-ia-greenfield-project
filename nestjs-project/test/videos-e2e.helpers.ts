import {
  ListMultipartUploadsCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import supertest from 'supertest';
import type request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import queueConfig from '../src/config/queue.config';
import storageConfig from '../src/config/storage.config';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/video-processing.constants';
import { STORAGE_S3_CLIENT } from '../src/storage/storage.constants';
import {
  TEST_QUEUE_PREFIX,
  testRedisConnection,
  UNREACHABLE_REDIS,
} from '../src/test/queue';
import { TEST_BUCKET } from '../src/test/storage';
import { UsersService } from '../src/users/users.service';
import type { InitiateVideoResponse } from '../src/videos/dto/initiate-video-response.dto';
import {
  Video,
  VideoProcessingStatus,
} from '../src/videos/entities/video.entity';

export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  message: string | string[];
}

export function bodyOf<T>(res: request.Response): T {
  return res.body as T;
}

export interface VideosE2eApp {
  app: INestApplication<App>;
  dataSource: DataSource;
  throttlerStorage: ThrottlerStorageService;
  queue: Queue;
  close: () => Promise<void>;
}

/**
 * Full `AppModule` with the global config of `main.ts`, wired to the MinIO
 * test bucket and to a queue under the per-run test prefix, so no application
 * bucket or Redis key is touched. `internalS3Client` replaces the internal S3
 * client (e.g. one on `UNREACHABLE_S3_ENDPOINT`) to simulate the storage
 * being down with a real network error. `redisUnreachable` points the queue
 * config at an address with nothing listening, so the application's own
 * `QueueModule` builds a producer queue that fails for real (the returned
 * `queue` stays on the healthy Redis, for assertions).
 */
export async function createVideosE2eApp(
  options: { internalS3Client?: S3Client; redisUnreachable?: boolean } = {},
): Promise<VideosE2eApp> {
  const queue = new Queue(VIDEO_PROCESSING_QUEUE, {
    connection: { ...testRedisConnection(), enableOfflineQueue: false },
    prefix: TEST_QUEUE_PREFIX,
  });
  await queue.waitUntilReady();

  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(storageConfig.KEY)
    .useValue({ ...storageConfig(), bucket: TEST_BUCKET });
  builder = options.redisUnreachable
    ? builder.overrideProvider(queueConfig.KEY).useValue({
        ...queueConfig(),
        connection: { ...UNREACHABLE_REDIS },
      })
    : builder
        .overrideProvider(getQueueToken(VIDEO_PROCESSING_QUEUE))
        .useValue(queue);
  if (options.internalS3Client) {
    builder = builder
      .overrideProvider(STORAGE_S3_CLIENT.INTERNAL)
      .useValue(options.internalS3Client);
  }
  const moduleFixture = await builder.compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  return {
    app,
    dataSource: moduleFixture.get(DataSource),
    throttlerStorage:
      moduleFixture.get<ThrottlerStorageService>(ThrottlerStorage),
    queue,
    close: async () => {
      await app.close();
      await queue.close();
    },
  };
}

export interface AuthenticatedUser {
  userId: string;
  channelId: string;
  authorization: string;
}

/**
 * Creates a user with its channel and returns a Bearer header with an access
 * token signed by the application's `JwtService` (same secret and options
 * the global guard verifies).
 */
export async function createAuthenticatedUser(
  app: INestApplication<App>,
): Promise<AuthenticatedUser> {
  const email = `videos_e2e_${randomUUID()}@example.com`;
  const user = await app
    .get(UsersService)
    .createUserWithChannel(email, 'hashed-password');
  const token = app
    .get(JwtService)
    .sign({ sub: user.id, email, jti: randomUUID() });
  return {
    userId: user.id,
    channelId: user.channel.id,
    authorization: `Bearer ${token}`,
  };
}

/** Upload ids of the in-progress multipart uploads of `key` in the test bucket. */
export async function openMultipartUploads(
  s3: S3Client,
  key: string,
): Promise<string[]> {
  const page = await s3.send(
    new ListMultipartUploadsCommand({ Bucket: TEST_BUCKET, Prefix: key }),
  );
  return (page.Uploads ?? [])
    .filter((upload) => upload.Key === key)
    .map((upload) => upload.UploadId as string);
}

export const VALID_INITIATE_BODY = {
  title: 'Meu vídeo',
  fileName: 'a.mp4',
  contentType: 'video/mp4',
  sizeBytes: 134217729,
} as const;

/** Creates a `draft` through `POST /videos` and returns the `201` body. */
export async function initiateVideo(
  app: INestApplication<App>,
  user: AuthenticatedUser,
  body: object = VALID_INITIATE_BODY,
): Promise<InitiateVideoResponse> {
  const res = await supertest(app.getHttpServer())
    .post('/videos')
    .set('Authorization', user.authorization)
    .send(body);
  if (res.status !== 201) {
    throw new Error(`POST /videos failed: ${res.status} ${res.text}`);
  }
  return bodyOf<InitiateVideoResponse>(res);
}

/** Media fixtures of `test/fixtures/video/`. */
export function videoFixture(name: string): Buffer {
  return readFileSync(join(__dirname, 'fixtures', 'video', name));
}

/**
 * A `ready` video of `user`: created through `POST /videos`, with
 * `h264-aac.mp4` stored as its `playback.mp4` in the test bucket and the row
 * moved to `ready` directly (the worker is out of the API suites).
 */
export async function createReadyVideo(
  ctx: Pick<VideosE2eApp, 'app' | 'dataSource'>,
  user: AuthenticatedUser,
  s3: S3Client,
): Promise<Video> {
  const { video } = await initiateVideo(ctx.app, user);
  const playbackKey = `videos/${video.id}/playback.mp4`;
  const playback = videoFixture('h264-aac.mp4');
  await s3.send(
    new PutObjectCommand({
      Bucket: TEST_BUCKET,
      Key: playbackKey,
      Body: playback,
      ContentType: 'video/mp4',
    }),
  );
  const repo = ctx.dataSource.getRepository(Video);
  await repo.update(video.id, {
    processing_status: VideoProcessingStatus.READY,
    processing_attempt: 1,
    size_bytes: playback.length,
    playback_key: playbackKey,
  });
  return repo.findOneByOrFail({ id: video.id });
}
