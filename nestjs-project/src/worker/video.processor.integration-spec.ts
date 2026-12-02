import {
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UnrecoverableError, type Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import workerConfig from '../config/worker.config';
import {
  VIDEO_PROCESSING_JOB_OPTIONS,
  type VideoProcessingJobData,
} from '../queue/video-processing.constants';
import { StorageModule } from '../storage/storage.module';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  TEST_BUCKET,
} from '../test/storage';
import { User } from '../users/entities/user.entity';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import { VideoStateModule } from '../videos/video-state.module';
import { ScratchDirService } from './scratch-dir.service';
import { VideoProcessor } from './video.processor';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const FIXTURES_DIR = join(__dirname, '../../test/fixtures/video');

describe('VideoProcessor (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let processor: VideoProcessor;
  let s3: S3Client;
  let scratchRoot: string;
  let channel: Channel;

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    scratchRoot = await mkdtemp(join(tmpdir(), 'worker-scratch-'));
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, workerConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideoStateModule,
        StorageModule,
      ],
      providers: [ScratchDirService, VideoProcessor],
    })
      .overrideProvider(storageConfig.KEY)
      .useValue({ ...storageConfig(), bucket: TEST_BUCKET })
      .overrideProvider(workerConfig.KEY)
      .useValue({ ...workerConfig(), scratchDir: scratchRoot })
      .compile();
    await module.init();
    dataSource = module.get(DataSource);
    processor = module.get(VideoProcessor);
  }, 30000);

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await clearTestBucket(s3);
    await module.close();
    s3.destroy();
    await rm(scratchRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await clearTestBucket(s3);
    const user = await dataSource.getRepository(User).save({
      email: `worker_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    channel = await dataSource.getRepository(Channel).save({
      name: 'Worker channel',
      nickname: `worker-${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
  });

  afterEach(async () => {
    // The job's scratch directory never survives the job.
    expect(await readdir(scratchRoot)).toEqual([]);
  });

  /** A video in `processing` at `attempt`, with `fixture` as its original. */
  async function processingVideo(
    fixture: string | null,
    overrides: Partial<Video> = {},
  ): Promise<Video> {
    const id = randomUUID();
    const originalKey = `videos/${id}/original`;
    if (fixture !== null) {
      await s3.send(
        new PutObjectCommand({
          Bucket: TEST_BUCKET,
          Key: originalKey,
          Body: await readFile(join(FIXTURES_DIR, fixture)),
        }),
      );
    }
    await dataSource.getRepository(Video).insert({
      id,
      slug: randomUUID().replace(/-/g, '').slice(0, 11),
      channel_id: channel.id,
      title: 'Meu vídeo',
      upload_id: 'upload-id',
      declared_size_bytes: 1,
      size_bytes: 1,
      original_key: originalKey,
      processing_status: VideoProcessingStatus.PROCESSING,
      processing_attempt: 1,
      ...overrides,
    });
    return rowOf(id);
  }

  async function rowOf(id: string): Promise<Video> {
    return dataSource.getRepository(Video).findOneByOrFail({ id });
  }

  function jobFor(
    video: Video,
    attempt = video.processing_attempt,
    attemptsMade = 0,
  ): Job<VideoProcessingJobData> {
    return {
      id: `${video.id}-${attempt}`,
      data: { videoId: video.id, attempt },
      attemptsMade,
      opts: { ...VIDEO_PROCESSING_JOB_OPTIONS },
    } as Job<VideoProcessingJobData>;
  }

  async function contentTypeOf(key: string): Promise<string | null> {
    try {
      const head = await s3.send(
        new HeadObjectCommand({ Bucket: TEST_BUCKET, Key: key }),
      );
      return head.ContentType ?? '';
    } catch (err) {
      if (err instanceof NotFound) return null;
      throw err;
    }
  }

  it('should turn h264-aac.mp4 into a ready video with metadata and both outputs', async () => {
    const video = await processingVideo('h264-aac.mp4');

    await expect(processor.process(jobFor(video))).resolves.toBe('ready');

    const row = await rowOf(video.id);
    expect(row).toMatchObject({
      processing_status: VideoProcessingStatus.READY,
      processing_error_code: null,
      width: 320,
      height: 180,
      video_codec: 'h264',
      audio_codec: 'aac',
      container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
      playback_key: `videos/${video.id}/playback.mp4`,
      thumbnail_key: `videos/${video.id}/thumbnail.jpg`,
    });
    expect(row.duration_seconds).toBeCloseTo(2, 1);
    expect(row.bit_rate).toBeGreaterThan(0);
    expect(await contentTypeOf(`videos/${video.id}/playback.mp4`)).toBe(
      'video/mp4',
    );
    expect(await contentTypeOf(`videos/${video.id}/thumbnail.jpg`)).toBe(
      'image/jpeg',
    );
  }, 30000);

  it.each([
    ['an attempt different from processing_attempt', { processing_attempt: 2 }],
    [
      'a video outside processing',
      { processing_status: VideoProcessingStatus.READY },
    ],
  ])(
    'should end successfully without touching the row or the storage for %s',
    async (_, overrides) => {
      const video = await processingVideo('h264-aac.mp4', overrides);

      await expect(processor.process(jobFor(video, 1))).resolves.toBe(
        'skipped-stale-job',
      );

      expect(await rowOf(video.id)).toEqual(video);
      expect(await contentTypeOf(`videos/${video.id}/playback.mp4`)).toBeNull();
      expect(
        await contentTypeOf(`videos/${video.id}/thumbnail.jpg`),
      ).toBeNull();
    },
  );

  it('should fail audio-only.m4a with NO_VIDEO_STREAM, remove the original and not retry', async () => {
    const video = await processingVideo('audio-only.m4a');

    await expect(processor.process(jobFor(video))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    expect(await rowOf(video.id)).toMatchObject({
      processing_status: VideoProcessingStatus.FAILED,
      processing_error_code: 'NO_VIDEO_STREAM',
    });
    expect(await contentTypeOf(video.original_key)).toBeNull();
  });

  it('should fail truncated.mp4 with UNSUPPORTED_FORMAT without retry while the storage is reachable', async () => {
    const video = await processingVideo('truncated.mp4');

    await expect(processor.process(jobFor(video))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    expect(await rowOf(video.id)).toMatchObject({
      processing_status: VideoProcessingStatus.FAILED,
      processing_error_code: 'UNSUPPORTED_FORMAT',
    });
  });

  it('should retry a missing original and mark PROCESSING_ERROR on the third run', async () => {
    const video = await processingVideo(null);

    for (const attemptsMade of [0, 1]) {
      await expect(
        processor.process(jobFor(video, 1, attemptsMade)),
      ).rejects.not.toBeInstanceOf(UnrecoverableError);
      expect(await rowOf(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.PROCESSING,
      });
    }

    await expect(
      processor.process(jobFor(video, 1, 2)),
    ).rejects.not.toBeInstanceOf(UnrecoverableError);

    expect(await rowOf(video.id)).toMatchObject({
      processing_status: VideoProcessingStatus.FAILED,
      processing_error_code: 'PROCESSING_ERROR',
    });
  });
});
