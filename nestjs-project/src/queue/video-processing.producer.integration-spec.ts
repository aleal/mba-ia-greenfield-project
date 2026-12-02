import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import queueConfig from '../config/queue.config';
import {
  obliterateQueue,
  TEST_QUEUE_PREFIX,
  testRedisConnection,
} from '../test/queue';
import { EnqueueFailedError } from './queue.errors';
import { QueueModule } from './queue.module';
import {
  VIDEO_PROCESSING_JOB,
  VIDEO_PROCESSING_QUEUE,
  type VideoProcessingJobData,
} from './video-processing.constants';
import { VideoProcessingProducer } from './video-processing.producer';

function compileQueueModule(
  configure: (
    builder: ReturnType<typeof Test.createTestingModule>,
  ) => ReturnType<typeof Test.createTestingModule>,
): Promise<TestingModule> {
  return configure(
    Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
      ],
    }),
  ).compile();
}

describe('VideoProcessingProducer (integration)', () => {
  describe('with Redis available', () => {
    let queue: Queue<VideoProcessingJobData>;
    let module: TestingModule;
    let producer: VideoProcessingProducer;

    beforeAll(async () => {
      // Same queue name and fail-fast connection as QueueModule, under the
      // per-run test prefix so no application keys are touched.
      queue = new Queue<VideoProcessingJobData>(VIDEO_PROCESSING_QUEUE, {
        connection: { ...testRedisConnection(), enableOfflineQueue: false },
        prefix: TEST_QUEUE_PREFIX,
      });
      await queue.waitUntilReady();
      module = await compileQueueModule((builder) =>
        builder
          .overrideProvider(getQueueToken(VIDEO_PROCESSING_QUEUE))
          .useValue(queue),
      );
      producer = module.get(VideoProcessingProducer);
    });

    afterAll(async () => {
      await obliterateQueue(queue);
      await module.close();
      await queue.close();
    });

    beforeEach(async () => {
      await obliterateQueue(queue);
    });

    it('should create the job {videoId}-1 with the payload, 3 attempts and 30 s exponential backoff', async () => {
      const videoId = randomUUID();

      await producer.enqueue(videoId, 1);

      const job = await queue.getJob(`${videoId}-1`);
      expect(job).toBeDefined();
      expect(job!.name).toBe(VIDEO_PROCESSING_JOB);
      expect(job!.data).toEqual({ videoId, attempt: 1 });
      expect(job!.opts.attempts).toBe(3);
      expect(job!.opts.backoff).toEqual({ type: 'exponential', delay: 30000 });
    });

    it('should create a second job {videoId}-2 while the first one is still retained', async () => {
      const videoId = randomUUID();

      await producer.enqueue(videoId, 1);
      await producer.enqueue(videoId, 2);

      const first = await queue.getJob(`${videoId}-1`);
      const second = await queue.getJob(`${videoId}-2`);
      expect(first?.data).toEqual({ videoId, attempt: 1 });
      expect(second?.data).toEqual({ videoId, attempt: 2 });
      expect(await queue.count()).toBe(2);
    });
  });

  describe('with Redis unreachable', () => {
    // Infrastructure failure simulated by pointing the queue connection at an
    // unreachable address — a real network error, no application mocks.
    const ENQUEUE_TIMEOUT_MS = 1000;
    let module: TestingModule;
    let producer: VideoProcessingProducer;

    beforeAll(async () => {
      module = await compileQueueModule((builder) =>
        builder.overrideProvider(queueConfig.KEY).useValue({
          connection: { host: 'unreachable-host', port: 9 },
          enqueueTimeoutMs: ENQUEUE_TIMEOUT_MS,
        }),
      );
      producer = module.get(VideoProcessingProducer);
    });

    afterAll(async () => {
      await module.close();
    });

    it('should reject with EnqueueFailedError within QUEUE_ENQUEUE_TIMEOUT_MS', async () => {
      const started = Date.now();

      const error = await producer
        .enqueue(randomUUID(), 1)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(EnqueueFailedError);
      expect(Date.now() - started).toBeLessThanOrEqual(
        ENQUEUE_TIMEOUT_MS + 250,
      );
    });
  });
});
