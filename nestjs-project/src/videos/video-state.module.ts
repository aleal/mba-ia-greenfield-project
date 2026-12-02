import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Video } from './entities/video.entity';
import { VideoStateService } from './video-state.service';

/** Video reads and state transitions, shared by the API and the worker. */
@Module({
  imports: [TypeOrmModule.forFeature([Video])],
  providers: [VideoStateService],
  exports: [VideoStateService],
})
export class VideoStateModule {}
