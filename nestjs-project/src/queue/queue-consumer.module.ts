import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import queueConfig from '../config/queue.config';
import { consumerRedisConnection } from './redis-connection';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.constants';

/**
 * Consumer side of `video-processing` (worker process). The `@nestjs/bullmq`
 * explorer builds the `@Processor`'s `Worker` with the connection and prefix
 * of this registered queue, so the worker gets the consumer connection
 * (waits for Redis to come back) while the API's `QueueModule` keeps the
 * fail-fast producer one.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: consumerRedisConnection(config.connection),
      }),
    }),
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: consumerRedisConnection(config.connection),
      }),
    }),
  ],
})
export class QueueConsumerModule {}
