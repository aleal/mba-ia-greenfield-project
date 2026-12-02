import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import queueConfig from '../config/queue.config';
import { EnqueueFailedError } from './queue.errors';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.constants';
import { VideoProcessingProducer } from './video-processing.producer';

const ENQUEUE_TIMEOUT_MS = 50;

describe('VideoProcessingProducer', () => {
  let producer: VideoProcessingProducer;
  let queue: { add: jest.Mock; on: jest.Mock };

  beforeEach(async () => {
    queue = { add: jest.fn(), on: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProducer,
        { provide: getQueueToken(VIDEO_PROCESSING_QUEUE), useValue: queue },
        {
          provide: queueConfig.KEY,
          useValue: {
            connection: { host: 'redis', port: 6379 },
            enqueueTimeoutMs: ENQUEUE_TIMEOUT_MS,
          },
        },
      ],
    }).compile();
    producer = module.get(VideoProcessingProducer);
  });

  it('should reject with EnqueueFailedError when add does not settle within the timeout', async () => {
    queue.add.mockReturnValue(new Promise(() => undefined));

    const started = Date.now();
    const error = await producer
      .enqueue('video-id', 1)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EnqueueFailedError);
    expect(((error as Error).cause as Error).message).toContain('timed out');
    expect(Date.now() - started).toBeLessThan(ENQUEUE_TIMEOUT_MS + 500);
  });

  it('should reject with EnqueueFailedError keeping the cause when add fails', async () => {
    const connectionError = new Error('Stream is not writeable');
    queue.add.mockRejectedValue(connectionError);

    const error = await producer
      .enqueue('video-id', 1)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EnqueueFailedError);
    expect((error as Error).cause).toBe(connectionError);
  });

  it('should register a queue error listener so connection errors are not unhandled', () => {
    expect(queue.on).toHaveBeenCalledWith('error', expect.any(Function));
  });
});
