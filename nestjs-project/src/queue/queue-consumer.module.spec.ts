import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import { QueueConsumerModule } from './queue-consumer.module';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.constants';

describe('QueueConsumerModule', () => {
  it('should register video-processing with the consumer connection recommended by BullMQ', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueConsumerModule,
      ],
    }).compile();

    const queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
    expect(queue.name).toBe(VIDEO_PROCESSING_QUEUE);
    // The explorer builds the Worker from these options: no retry cap per
    // command and the offline queue on, so it waits for Redis to come back.
    expect(queue.opts.connection).toEqual({
      ...queueConfig().connection,
      maxRetriesPerRequest: null,
      enableOfflineQueue: true,
    });

    await module.close();
  }, 30000);
});
