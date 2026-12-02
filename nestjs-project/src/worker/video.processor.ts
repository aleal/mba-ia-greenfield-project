import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { join } from 'node:path';
import {
  VIDEO_PROCESSING_QUEUE,
  type VideoProcessingJobData,
} from '../queue/video-processing.constants';
import { StoragePresignerService } from '../storage/storage-presigner.service';
import { StorageService } from '../storage/storage.service';
import {
  type Video,
  VideoProcessingErrorCode,
  VideoProcessingStatus,
} from '../videos/entities/video.entity';
import { VideoStateService } from '../videos/video-state.service';
import { playbackKeyFor, thumbnailKeyFor } from '../videos/videos.constants';
import { buildPlayback, extractThumbnail } from './media/ffmpeg';
import { FfprobeFailedError, probe } from './media/ffprobe';
import { analyzeProbe, type ProbeRejectionCode } from './media/probe-analysis';
import { ScratchDirService } from './scratch-dir.service';

/** BullMQ default lock (30 s), declared explicitly with the stall limit. */
export const VIDEO_PROCESSOR_OPTIONS = {
  lockDuration: 30_000,
  maxStalledCount: 1,
} as const;

export const OUTPUT_CONTENT_TYPE = {
  PLAYBACK: 'video/mp4',
  THUMBNAIL: 'image/jpeg',
} as const;

const SCRATCH_FILE = {
  PLAYBACK: 'playback.mp4',
  THUMBNAIL: 'thumbnail.jpg',
} as const;

/** How a job ended without an error (the job's return value). */
export type VideoJobOutcome =
  | 'ready'
  | 'skipped-stale-job'
  | 'discarded-final-update';

/** True when this run is the job's last attempt (no BullMQ retry left). */
export function isLastAttempt(job: Job): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/**
 * Consumer of `video-processing`, registered only in `WorkerModule`. Every
 * final write is conditioned on the job's attempt, so stale/ghost jobs never
 * overwrite a newer attempt. Permanent rejections end with
 * `UnrecoverableError` (no retry); transient failures are rethrown for the
 * BullMQ retry and mark `PROCESSING_ERROR` on the last attempt.
 */
@Processor(VIDEO_PROCESSING_QUEUE, VIDEO_PROCESSOR_OPTIONS)
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(
    private readonly videoState: VideoStateService,
    private readonly storage: StorageService,
    private readonly presigner: StoragePresignerService,
    private readonly scratch: ScratchDirService,
  ) {
    super();
  }

  async process(job: Job<VideoProcessingJobData>): Promise<VideoJobOutcome> {
    const { videoId, attempt } = job.data;
    const video = await this.videoState.findById(videoId);
    if (
      video === null ||
      video.processing_status !== VideoProcessingStatus.PROCESSING ||
      video.processing_attempt !== attempt
    ) {
      this.logger.log(
        `Job ${job.id} skipped: video ${videoId} is ${video?.processing_status ?? 'missing'} at attempt ${video?.processing_attempt ?? '-'}, job attempt ${attempt}`,
      );
      return 'skipped-stale-job';
    }

    const dir = await this.scratch.create(videoId, attempt);
    try {
      return await this.processVideo(video, attempt, dir);
    } catch (error) {
      if (error instanceof UnrecoverableError) throw error;
      await this.handleTransientFailure(job, error);
      throw error;
    } finally {
      await this.scratch.remove(dir);
    }
  }

  @OnWorkerEvent('stalled')
  onStalled(jobId: string): void {
    this.logger.warn(`Job ${jobId} stalled (lock lost) and returns to wait`);
  }

  private async processVideo(
    video: Video,
    attempt: number,
    dir: string,
  ): Promise<VideoJobOutcome> {
    const key = video.original_key;
    await this.storage.headObject(key);
    const { url } = await this.presigner.presignInternalRead(key);

    let probed: Awaited<ReturnType<typeof probe>>;
    try {
      probed = await probe(url);
    } catch (error) {
      if (!(error instanceof FfprobeFailedError)) throw error;
      // Probe failed: if the original is still readable the file itself is
      // the problem (permanent); otherwise the storage failed (transient).
      await this.storage.headObject(key);
      this.logger.warn(
        `ffprobe failed for video ${video.id} with the original present: ${describe(error)}`,
      );
      return this.reject(
        video,
        attempt,
        VideoProcessingErrorCode.UNSUPPORTED_FORMAT,
      );
    }

    const analysis = analyzeProbe(probed);
    if (!analysis.accepted) {
      return this.reject(video, attempt, analysis.code);
    }

    const playbackPath = join(dir, SCRATCH_FILE.PLAYBACK);
    const thumbnailPath = join(dir, SCRATCH_FILE.THUMBNAIL);
    await extractThumbnail(url, analysis, thumbnailPath);
    await buildPlayback(url, analysis, playbackPath);

    const keys = {
      playbackKey: playbackKeyFor(video.id),
      thumbnailKey: thumbnailKeyFor(video.id),
    };
    await this.storage.uploadFile(
      keys.playbackKey,
      playbackPath,
      OUTPUT_CONTENT_TYPE.PLAYBACK,
    );
    await this.storage.uploadFile(
      keys.thumbnailKey,
      thumbnailPath,
      OUTPUT_CONTENT_TYPE.THUMBNAIL,
    );

    const applied = await this.videoState.markReady(
      video.id,
      attempt,
      analysis.metadata,
      keys,
    );
    if (!applied) {
      this.logger.warn(
        `Video ${video.id} attempt ${attempt}: ready update affected 0 rows; result discarded`,
      );
      return 'discarded-final-update';
    }
    this.logger.log(`Video ${video.id} attempt ${attempt} is ready`);
    return 'ready';
  }

  /**
   * Permanent rejection: conditional `failed` update, then (only if it
   * applied) best-effort delete of the original, then no retry.
   */
  private async reject(
    video: Video,
    attempt: number,
    code: ProbeRejectionCode,
  ): Promise<VideoJobOutcome> {
    const applied = await this.videoState.markFailed(video.id, attempt, code);
    if (!applied) {
      this.logger.warn(
        `Video ${video.id} attempt ${attempt}: ${code} update affected 0 rows; job ends`,
      );
      return 'discarded-final-update';
    }
    try {
      await this.storage.deleteObject(video.original_key);
    } catch (error) {
      // Best-effort cleanup inside a background job: logged, never retried.
      this.logger.error(
        `Video ${video.id}: failed to delete original ${video.original_key} after ${code}: ${describe(error)}`,
      );
    }
    throw new UnrecoverableError(code);
  }

  /** Logs the transient failure and, on the last attempt, marks the video. */
  private async handleTransientFailure(
    job: Job<VideoProcessingJobData>,
    error: unknown,
  ): Promise<void> {
    const { videoId, attempt } = job.data;
    const last = isLastAttempt(job);
    this.logger.error(
      `Job ${job.id} (video ${videoId}, attempt ${attempt}) failed on run ${job.attemptsMade + 1}/${job.opts.attempts ?? 1}${last ? ' — last run' : ''}: ${describe(error)}`,
    );
    if (!last) return;
    const applied = await this.videoState.markFailed(
      videoId,
      attempt,
      VideoProcessingErrorCode.PROCESSING_ERROR,
    );
    if (!applied) {
      this.logger.warn(
        `Video ${videoId} attempt ${attempt}: PROCESSING_ERROR update affected 0 rows`,
      );
    }
  }
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause =
    error.cause instanceof Error ? ` (cause: ${error.cause.message})` : '';
  return `${error.name}: ${error.message}${cause}`;
}
