import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { rootConfigModule, rootTypeOrmModule } from '../config/root-imports';
import { QueueConsumerModule } from '../queue/queue-consumer.module';
import { StorageModule } from '../storage/storage.module';
import { User } from '../users/entities/user.entity';
import { VideoStateModule } from '../videos/video-state.module';
import { ScratchDirService } from './scratch-dir.service';
import { VideoProcessor } from './video.processor';

/**
 * Root module of the worker process (`src/worker/main.ts`). The
 * `video-processing` consumer is registered only here, so the API process
 * never consumes jobs.
 */
@Module({
  imports: [
    rootConfigModule(),
    rootTypeOrmModule(),
    // `autoLoadEntities` only sees entities registered via `forFeature`; the
    // worker reads only `Video`, but its relation graph (Video → Channel →
    // User) must be in the metadata for the DataSource to build.
    TypeOrmModule.forFeature([Channel, User]),
    VideoStateModule,
    StorageModule,
    QueueConsumerModule,
  ],
  providers: [ScratchDirService, VideoProcessor],
})
export class WorkerModule {}
