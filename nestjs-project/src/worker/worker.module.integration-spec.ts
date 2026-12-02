import { BULL_CONFIG_DEFAULT_TOKEN } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue, type Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import queueConfig from '../config/queue.config';
import workerConfig from '../config/worker.config';
import {
  VIDEO_PROCESSING_JOB,
  VIDEO_PROCESSING_QUEUE,
  type VideoProcessingJobData,
} from '../queue/video-processing.constants';
import {
  obliterateQueue,
  TEST_QUEUE_PREFIX,
  testRedisConnection,
} from '../test/queue';
import {
  createRedisOutageProxy,
  type RedisOutageProxy,
} from '../test/redis-outage-proxy';
import { VideoProcessor } from './video.processor';
import { WorkerModule } from './worker.module';

/** How long Redis stays "down" for the worker in the restart scenario. */
const OUTAGE_MS = 1500;
/** Upper bound for the worker to reconnect and finish the job afterwards. */
const RECOVERY_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 100;

async function waitForState(
  job: Job,
  expected: string,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let state = await job.getState();
  while (state !== expected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    state = await job.getState();
  }
  return state;
}

describe('WorkerModule (integration): consumer across a Redis restart', () => {
  let proxy: RedisOutageProxy;
  let module: TestingModule;
  let producer: Queue<VideoProcessingJobData>;
  let scratchDir: string;

  beforeAll(async () => {
    proxy = await createRedisOutageProxy();
    scratchDir = await mkdtemp(join(tmpdir(), 'worker-outage-scratch-'));
    // Real WorkerModule wiring (QueueConsumerModule → explorer → Worker); only
    // the Redis address (through the proxy), the key prefix and the scratch
    // directory are test values.
    module = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(queueConfig.KEY)
      .useValue({ ...queueConfig(), connection: proxy.address })
      .overrideProvider(BULL_CONFIG_DEFAULT_TOKEN)
      .useValue({ prefix: TEST_QUEUE_PREFIX })
      .overrideProvider(workerConfig.KEY)
      .useValue({ ...workerConfig(), scratchDir })
      .compile();
    await module.init();
    await module.get(VideoProcessor).worker.waitUntilReady();
    // Jobs are added straight to Redis, never through the proxy.
    producer = new Queue(VIDEO_PROCESSING_QUEUE, {
      connection: testRedisConnection(),
      prefix: TEST_QUEUE_PREFIX,
    });
  }, 60000);

  afterAll(async () => {
    await proxy.start().catch(() => undefined);
    await module.close();
    await obliterateQueue(producer);
    await producer.close();
    await proxy.close();
    await rm(scratchDir, { recursive: true, force: true });
  });

  it('should consume a job enqueued while Redis was down once Redis is back', async () => {
    // Arrange: Redis goes down for the worker; a job waits in the queue.
    await proxy.stop();
    const job = await producer.add(
      VIDEO_PROCESSING_JOB,
      { videoId: randomUUID(), attempt: 1 },
      { jobId: `outage-${randomUUID()}` },
    );
    await new Promise((resolve) => setTimeout(resolve, OUTAGE_MS));
    expect(await job.getState()).toBe('waiting');

    // Act: Redis comes back.
    await proxy.start();

    // Assert: the same worker reconnects and processes it (a job for a video
    // that does not exist ends as a stale job, with no storage or DB writes).
    expect(await waitForState(job, 'completed', RECOVERY_TIMEOUT_MS)).toBe(
      'completed',
    );
    const done = await producer.getJob(job.id as string);
    expect(done?.returnvalue).toBe('skipped-stale-job');
    expect(module.get(VideoProcessor).worker.isRunning()).toBe(true);
  }, 30000);
});
