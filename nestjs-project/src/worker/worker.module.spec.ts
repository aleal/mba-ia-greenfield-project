import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { VIDEO_PROCESSING_QUEUE } from '../queue/video-processing.constants';
import { StoragePresignerService } from '../storage/storage-presigner.service';
import { StorageService } from '../storage/storage.service';
import { VideoStateService } from '../videos/video-state.service';
import { ScratchDirService } from './scratch-dir.service';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile with config, database, video state, storage and queue', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(ScratchDirService)).toBeInstanceOf(ScratchDirService);
    expect(module.get(VideoStateService)).toBeInstanceOf(VideoStateService);
    expect(module.get(StorageService)).toBeInstanceOf(StorageService);
    expect(module.get(StoragePresignerService)).toBeInstanceOf(
      StoragePresignerService,
    );
    const queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
    expect(queue.name).toBe(VIDEO_PROCESSING_QUEUE);
    // The consumer's Worker inherits this connection: it must be the
    // consumer one, never the API producer's fail-fast connection.
    expect(queue.opts.connection).toMatchObject({
      maxRetriesPerRequest: null,
      enableOfflineQueue: true,
    });

    await module.close();
  }, 30000);
});
