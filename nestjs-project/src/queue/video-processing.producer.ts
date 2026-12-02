import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import { EnqueueFailedError } from './queue.errors';
import {
  VIDEO_PROCESSING_JOB,
  VIDEO_PROCESSING_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
  videoProcessingJobId,
  type VideoProcessingJobData,
} from './video-processing.constants';

@Injectable()
export class VideoProcessingProducer {
  private readonly logger = new Logger(VideoProcessingProducer.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<VideoProcessingJobData>,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {
    // Connection errors surface on `enqueue`; without a listener BullMQ only
    // prints them to the console.
    this.queue.on('error', (error) =>
      this.logger.warn(`Queue connection error: ${error.message}`),
    );
  }

  /**
   * Adds the `process` job for this attempt, bounded by
   * `QUEUE_ENQUEUE_TIMEOUT_MS`. Rejects with `EnqueueFailedError` on a
   * connection error or timeout so the caller can compensate. An `add` that
   * times out but still reaches Redis becomes a ghost job, discarded by the
   * worker's attempt guard.
   */
  async enqueue(videoId: string, attempt: number): Promise<void> {
    const timeoutMs = this.config.enqueueTimeoutMs;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`enqueue timed out after ${timeoutMs} ms`)),
        timeoutMs,
      );
    });

    try {
      await Promise.race([
        this.queue.add(
          VIDEO_PROCESSING_JOB,
          { videoId, attempt },
          {
            ...VIDEO_PROCESSING_JOB_OPTIONS,
            jobId: videoProcessingJobId(videoId, attempt),
          },
        ),
        timeout,
      ]);
    } catch (error) {
      throw new EnqueueFailedError(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
