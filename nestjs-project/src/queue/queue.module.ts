import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import queueConfig from '../config/queue.config';
import { producerRedisConnection } from './redis-connection';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.constants';
import { VideoProcessingProducer } from './video-processing.producer';

/**
 * Producer side of `video-processing` (API process). The worker process uses
 * `QueueConsumerModule` instead, with the consumer connection.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: { ...config.connection },
      }),
    }),
    // The producer's connection fails fast while Redis is down instead of
    // buffering commands until it reconnects. The per-queue `connection`
    // replaces the root one (shallow merge), so it is declared in full.
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: producerRedisConnection(config.connection),
      }),
    }),
  ],
  providers: [VideoProcessingProducer],
  exports: [VideoProcessingProducer],
})
export class QueueModule {}
