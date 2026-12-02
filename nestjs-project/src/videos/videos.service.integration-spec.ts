import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  type S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsModule } from '../channels/channels.module';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import workerConfig from '../config/worker.config';
import { QueueModule } from '../queue/queue.module';
import {
  VIDEO_PROCESSING_QUEUE,
  videoProcessingJobId,
} from '../queue/video-processing.constants';
import { STORAGE_S3_CLIENT } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  obliterateQueue,
  TEST_QUEUE_PREFIX,
  testRedisConnection,
} from '../test/queue';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  sendPresignedRequest,
  TEST_BUCKET,
  UNREACHABLE_S3_ENDPOINT,
} from '../test/storage';
import { User } from '../users/entities/user.entity';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import {
  InvalidUploadPartsException,
  StorageUnavailableException,
  UploadExpiredException,
  VideoNotInUploadException,
} from './exceptions/video.exceptions';
import { VideoStateModule } from './video-state.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

const FIXTURES_DIR = join(__dirname, '..', '..', 'test', 'fixtures', 'video');
const fixture = (name: string): Buffer =>
  readFileSync(join(FIXTURES_DIR, name));

/** Real `video-processing` queue under the per-run test prefix. */
function createTestQueue(): Queue {
  return new Queue(VIDEO_PROCESSING_QUEUE, {
    connection: { ...testRedisConnection(), enableOfflineQueue: false },
    prefix: TEST_QUEUE_PREFIX,
  });
}

/**
 * `VideosService` against the real Postgres, the MinIO test bucket and Redis
 * (`queue`, under the test prefix). `internalClient` replaces the internal S3
 * client (storage-down scenarios).
 */
async function createVideosServiceModule(
  queue: Queue,
  internalClient?: S3Client,
): Promise<TestingModule> {
  let builder = Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        load: [storageConfig, workerConfig, queueConfig],
      }),
      TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
      VideoStateModule,
      ChannelsModule,
      StorageModule,
      QueueModule,
    ],
    providers: [VideosService],
  })
    .overrideProvider(storageConfig.KEY)
    .useValue({ ...storageConfig(), bucket: TEST_BUCKET })
    .overrideProvider(getQueueToken(VIDEO_PROCESSING_QUEUE))
    .useValue(queue);
  if (internalClient) {
    builder = builder
      .overrideProvider(STORAGE_S3_CLIENT.INTERNAL)
      .useValue(internalClient);
  }
  return builder.compile();
}

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let dataSource: DataSource;
  let s3: S3Client;
  let queue: Queue;
  let userCounter = 0;

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    queue = createTestQueue();
    await queue.waitUntilReady();
    module = await createVideosServiceModule(queue);
    service = module.get(VideosService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await clearTestBucket(s3);
    await cleanAllTables(dataSource);
    await obliterateQueue(queue);
    await module.close();
    await queue.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await clearTestBucket(s3);
    await obliterateQueue(queue);
  });

  async function createUserWithChannel(): Promise<User> {
    const n = ++userCounter;
    const user = await dataSource.getRepository(User).save({
      email: `videos_svc_${n}@example.com`,
      password: 'hashed',
    });
    await dataSource.getRepository(Channel).save({
      name: `Channel ${n}`,
      nickname: `videos-svc-${n}`,
      user_id: user.id,
    });
    return user;
  }

  async function openUploadsFor(key: string): Promise<string[]> {
    const page = await s3.send(
      new ListMultipartUploadsCommand({ Bucket: TEST_BUCKET, Prefix: key }),
    );
    return (page.Uploads ?? [])
      .filter((u) => u.Key === key)
      .map((u) => u.UploadId as string);
  }

  describe('initiate', () => {
    it('should persist a draft row whose upload_id is an open multipart in the bucket', async () => {
      const user = await createUserWithChannel();

      const result = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 134217729,
      });

      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: result.video.id });
      expect(row).toMatchObject({
        slug: result.video.slug,
        processing_status: VideoProcessingStatus.DRAFT,
        declared_size_bytes: 134217729,
        size_bytes: null,
        original_key: `videos/${row.id}/original`,
      });
      expect(await openUploadsFor(row.original_key)).toEqual([row.upload_id]);
    });
  });

  describe('listUploadedParts', () => {
    let user: User;
    let row: Video;

    beforeEach(async () => {
      user = await createUserWithChannel();
      const { video } = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 134217729,
      });
      row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: video.id });
    });

    async function uploadPart(
      partNumber: number,
      body: Buffer,
    ): Promise<string> {
      const output = await s3.send(
        new UploadPartCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
          PartNumber: partNumber,
          Body: body,
        }),
      );
      return output.ETag as string;
    }

    it('should list the parts stored in MinIO with etag and size', async () => {
      const etag1 = await uploadPart(1, Buffer.alloc(1024, 1));
      const etag2 = await uploadPart(2, Buffer.alloc(512, 2));

      const parts = await service.listUploadedParts(user.id, row.slug);

      expect(parts).toEqual([
        { partNumber: 1, etag: etag1, sizeBytes: 1024 },
        { partNumber: 2, etag: etag2, sizeBytes: 512 },
      ]);
    });

    it('should throw UploadExpiredException for an aborted upload and keep the video draft', async () => {
      await s3.send(
        new AbortMultipartUploadCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
        }),
      );

      await expect(
        service.listUploadedParts(user.id, row.slug),
      ).rejects.toBeInstanceOf(UploadExpiredException);
      const reloaded = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: row.id });
      expect(reloaded.processing_status).toBe(VideoProcessingStatus.DRAFT);
    });

    it('should throw VideoNotInUploadException for an upload already completed in storage', async () => {
      const etag = await uploadPart(1, Buffer.alloc(1024, 1));
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
          MultipartUpload: { Parts: [{ PartNumber: 1, ETag: etag }] },
        }),
      );

      await expect(
        service.listUploadedParts(user.id, row.slug),
      ).rejects.toBeInstanceOf(VideoNotInUploadException);
    });
  });

  describe('getPartUrls', () => {
    it('should emit a public URL whose PUT stores the part in MinIO', async () => {
      const user = await createUserWithChannel();
      const { video } = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 134217729,
      });

      const { parts } = await service.getPartUrls(user.id, video.slug, [1]);
      const put = await sendPresignedRequest(parts[0].url, {
        method: 'PUT',
        body: Buffer.alloc(4096, 7),
      });

      expect(new URL(parts[0].url).origin).toBe(
        new URL(process.env.S3_PUBLIC_ENDPOINT as string).origin,
      );
      expect(put.status).toBe(200);
      await expect(
        service.listUploadedParts(user.id, video.slug),
      ).resolves.toEqual([
        { partNumber: 1, etag: put.headers.etag, sizeBytes: 4096 },
      ]);
    });
  });

  describe('upload completion (runCompleteStoragePhase, complete)', () => {
    let user: User;

    beforeEach(async () => {
      user = await createUserWithChannel();
    });

    /** A `draft` whose multipart holds `body` as part 1; returns its ETag. */
    async function draftWithUploadedFile(
      body: Buffer,
      declaredSizeBytes = body.length,
    ): Promise<{ row: Video; etag: string }> {
      const { video } = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: declaredSizeBytes,
      });
      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: video.id });
      const output = await s3.send(
        new UploadPartCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
          PartNumber: 1,
          Body: body,
        }),
      );
      return { row, etag: output.ETag as string };
    }

    async function reload(row: Video): Promise<Video> {
      return dataSource.getRepository(Video).findOneByOrFail({ id: row.id });
    }

    it('should accept h264-aac.mp4 with its real size and assemble the original', async () => {
      const file = fixture('h264-aac.mp4');
      const { row, etag } = await draftWithUploadedFile(file);

      const verdict = await service.runCompleteStoragePhase(row, [
        { partNumber: 1, etag },
      ]);

      expect(verdict).toEqual({ outcome: 'accepted', sizeBytes: file.length });
      const head = await s3.send(
        new HeadObjectCommand({ Bucket: TEST_BUCKET, Key: row.original_key }),
      );
      expect(head.ContentLength).toBe(file.length);
      expect((await reload(row)).processing_status).toBe(
        VideoProcessingStatus.DRAFT,
      );
    });

    it('should reject INVALID_SIZE when the declared size differs from the real size', async () => {
      const file = fixture('h264-aac.mp4');
      const { row, etag } = await draftWithUploadedFile(file, file.length + 1);

      const verdict = await service.runCompleteStoragePhase(row, [
        { partNumber: 1, etag },
      ]);

      expect(verdict).toEqual({
        outcome: 'rejected',
        code: 'INVALID_SIZE',
        sizeBytes: file.length,
      });
    });

    it('should reject INVALID_CONTENT for not-video.pdf', async () => {
      const file = fixture('not-video.pdf');
      const { row, etag } = await draftWithUploadedFile(file);

      const verdict = await service.runCompleteStoragePhase(row, [
        { partNumber: 1, etag },
      ]);

      expect(verdict).toEqual({
        outcome: 'rejected',
        code: 'INVALID_CONTENT',
        sizeBytes: file.length,
      });
    });

    it('should resume an upload completed outside the call, ignoring a parts list that does not match', async () => {
      const file = fixture('h264-aac.mp4');
      const { row, etag } = await draftWithUploadedFile(file);
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
          MultipartUpload: { Parts: [{ PartNumber: 1, ETag: etag }] },
        }),
      );

      const verdict = await service.runCompleteStoragePhase(row, [
        { partNumber: 7, etag: '"not-a-real-etag"' },
      ]);

      expect(verdict).toEqual({ outcome: 'accepted', sizeBytes: file.length });
    });

    it('should throw InvalidUploadPartsException for a wrong etag and keep the video draft', async () => {
      const { row } = await draftWithUploadedFile(fixture('h264-aac.mp4'));

      await expect(
        service.runCompleteStoragePhase(row, [
          { partNumber: 1, etag: '"0123456789abcdef0123456789abcdef"' },
        ]),
      ).rejects.toBeInstanceOf(InvalidUploadPartsException);
      expect((await reload(row)).processing_status).toBe(
        VideoProcessingStatus.DRAFT,
      );
    });

    it('complete should move the video to processing and enqueue {videoId}-1 in Redis', async () => {
      const file = fixture('h264-aac.mp4');
      const { row, etag } = await draftWithUploadedFile(file);

      const response = await service.complete(user.id, row.slug, [
        { partNumber: 1, etag },
      ]);

      expect(response.processingStatus).toBe(VideoProcessingStatus.PROCESSING);
      const stored = await reload(row);
      expect(stored).toMatchObject({
        processing_status: VideoProcessingStatus.PROCESSING,
        processing_attempt: 1,
        size_bytes: file.length,
      });
      const job = await queue.getJob(videoProcessingJobId(row.id, 1));
      expect(job?.data).toEqual({ videoId: row.id, attempt: 1 });
    });

    it('complete should let exactly one of two concurrent calls win, with a single job', async () => {
      const { row, etag } = await draftWithUploadedFile(
        fixture('h264-aac.mp4'),
      );
      const parts = [{ partNumber: 1, etag }];

      const results = await Promise.allSettled([
        service.complete(user.id, row.slug, parts),
        service.complete(user.id, row.slug, parts),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(VideoNotInUploadException);
      const jobs = await queue.getJobs();
      expect(jobs.map((j) => j.id)).toEqual([videoProcessingJobId(row.id, 1)]);
      expect((await reload(row)).processing_attempt).toBe(1);
    });
  });

  describe('reprocess', () => {
    it('should move a PROCESSING_ERROR video to processing and enqueue {videoId}-{n} with the incremented counter', async () => {
      const user = await createUserWithChannel();
      const { video } = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 1000,
      });
      const repo = dataSource.getRepository(Video);
      await repo.update(video.id, {
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: 'PROCESSING_ERROR',
        processing_attempt: 2,
      });

      const response = await service.reprocess(user.id, video.slug);

      expect(response.processingStatus).toBe(VideoProcessingStatus.PROCESSING);
      expect(response.processingErrorCode).toBeUndefined();
      expect(await repo.findOneByOrFail({ id: video.id })).toMatchObject({
        processing_status: VideoProcessingStatus.PROCESSING,
        processing_error_code: null,
        processing_attempt: 3,
      });
      const job = await queue.getJob(videoProcessingJobId(video.id, 3));
      expect(job?.data).toEqual({ videoId: video.id, attempt: 3 });
    });
  });

  describe('with the storage unreachable', () => {
    let downModule: TestingModule;
    let downService: VideosService;
    let unreachable: S3Client;

    beforeAll(async () => {
      unreachable = createTestS3Client(UNREACHABLE_S3_ENDPOINT);
      downModule = await createVideosServiceModule(queue, unreachable);
      downService = downModule.get(VideosService);
    });

    afterAll(async () => {
      await downModule.close();
    });

    it('should throw StorageUnavailableException and create no row', async () => {
      const user = await createUserWithChannel();

      await expect(
        downService.initiate(user.id, {
          title: 'Meu vídeo',
          fileName: 'a.mp4',
          contentType: 'video/mp4',
          sizeBytes: 1000,
        }),
      ).rejects.toBeInstanceOf(StorageUnavailableException);
      expect(await dataSource.getRepository(Video).count()).toBe(0);
    }, 30000);

    it('should fail the complete storage phase with StorageUnavailableException and leave the row unchanged', async () => {
      // The draft is created on the healthy app; the storage phase then runs
      // against the unreachable endpoint (real DNS failure, no mock).
      const user = await createUserWithChannel();
      const { video } = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 1000,
      });
      const repo = dataSource.getRepository(Video);
      const before = await repo.findOneByOrFail({ id: video.id });

      await expect(
        downService.runCompleteStoragePhase(before, [
          { partNumber: 1, etag: '"etag"' },
        ]),
      ).rejects.toBeInstanceOf(StorageUnavailableException);
      expect(await repo.findOneByOrFail({ id: video.id })).toEqual(before);
    }, 30000);
  });
});
