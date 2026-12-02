import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository, UpdateResult } from 'typeorm';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import {
  Video,
  VideoProcessingErrorCode,
  VideoProcessingStatus,
} from './entities/video.entity';
import { VideoSlugConflictError } from './video-state.errors';

export interface CreateDraftInput {
  id: string;
  slug: string;
  channelId: string;
  title: string;
  uploadId: string;
  declaredSizeBytes: number;
  originalKey: string;
}

/** Metadata extracted by the worker, persisted on `processing → ready`. */
export interface VideoReadyMetadata {
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string | null;
  containerFormat: string;
  bitRate: number | null;
}

export interface VideoOutputKeys {
  playbackKey: string;
  thumbnailKey: string;
}

/** Permanent rejections applied by the complete (transition 2). */
export type DraftRejectionCode =
  | typeof VideoProcessingErrorCode.INVALID_SIZE
  | typeof VideoProcessingErrorCode.INVALID_CONTENT;

/** Failures applied by the worker (transition 4). */
export type ProcessingFailureCode =
  | typeof VideoProcessingErrorCode.UNSUPPORTED_FORMAT
  | typeof VideoProcessingErrorCode.NO_VIDEO_STREAM
  | typeof VideoProcessingErrorCode.PROCESSING_ERROR;

const SLUG_COLUMN = 'slug';

/**
 * Reads and transitions of `processing_status`, shared by the API and the
 * worker. Every transition is a single conditional `UPDATE … WHERE …` with the
 * source state in the `WHERE`, so concurrent callers race on the row and
 * exactly one wins; losers observe 0 affected rows.
 */
@Injectable()
export class VideoStateService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
  ) {}

  async findById(id: string): Promise<Video | null> {
    return this.videoRepository.findOneBy({ id });
  }

  async findOwnedBySlug(
    channelId: string,
    slug: string,
  ): Promise<Video | null> {
    return this.videoRepository.findOneBy({ slug, channel_id: channelId });
  }

  /**
   * Inserts the `draft` row. A unique violation on `slug` surfaces as
   * `VideoSlugConflictError` so the caller can retry with a new slug and the
   * same id.
   */
  async createDraft(input: CreateDraftInput): Promise<Video> {
    try {
      await this.videoRepository.insert({
        id: input.id,
        slug: input.slug,
        channel_id: input.channelId,
        title: input.title,
        upload_id: input.uploadId,
        declared_size_bytes: input.declaredSizeBytes,
        size_bytes: null,
        original_key: input.originalKey,
      });
    } catch (err) {
      if (isPgUniqueViolationOnColumn(err, SLUG_COLUMN)) {
        throw new VideoSlugConflictError(input.slug);
      }
      throw err;
    }
    return this.videoRepository.findOneByOrFail({ id: input.id });
  }

  /**
   * Transition 1 (`draft → processing`). Returns the new `processing_attempt`,
   * or `null` when the video is no longer `draft`.
   */
  async startProcessingFromDraft(
    id: string,
    sizeBytes: number,
  ): Promise<number | null> {
    const result = await this.videoRepository
      .createQueryBuilder()
      .update(Video)
      .set({
        processing_status: VideoProcessingStatus.PROCESSING,
        processing_error_code: null,
        processing_attempt: () => 'processing_attempt + 1',
        size_bytes: sizeBytes,
      })
      .where('id = :id', { id })
      .andWhere('processing_status = :from', {
        from: VideoProcessingStatus.DRAFT,
      })
      .returning(['processing_attempt'])
      .execute();
    return returnedAttempt(result);
  }

  /**
   * Transition 5 (`failed + PROCESSING_ERROR → processing`). Returns the new
   * `processing_attempt`, or `null` when the video is not reprocessable.
   */
  async startReprocessing(id: string): Promise<number | null> {
    const result = await this.videoRepository
      .createQueryBuilder()
      .update(Video)
      .set({
        processing_status: VideoProcessingStatus.PROCESSING,
        processing_error_code: null,
        processing_attempt: () => 'processing_attempt + 1',
      })
      .where('id = :id', { id })
      .andWhere('processing_status = :from', {
        from: VideoProcessingStatus.FAILED,
      })
      .andWhere('processing_error_code = :code', {
        code: VideoProcessingErrorCode.PROCESSING_ERROR,
      })
      .returning(['processing_attempt'])
      .execute();
    return returnedAttempt(result);
  }

  /** Transition 2 (`draft → failed`) with the real size read from storage. */
  async rejectDraft(
    id: string,
    code: DraftRejectionCode,
    sizeBytes: number,
  ): Promise<boolean> {
    const result = await this.videoRepository
      .createQueryBuilder()
      .update(Video)
      .set({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: code,
        size_bytes: sizeBytes,
      })
      .where('id = :id', { id })
      .andWhere('processing_status = :from', {
        from: VideoProcessingStatus.DRAFT,
      })
      .execute();
    return result.affected === 1;
  }

  /**
   * Transition 4 applied by the API when the enqueue fails. Conditioned only
   * on `processing`; `processing_attempt` is never reverted.
   */
  async compensateEnqueueFailure(id: string): Promise<boolean> {
    const result = await this.videoRepository
      .createQueryBuilder()
      .update(Video)
      .set({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: VideoProcessingErrorCode.PROCESSING_ERROR,
      })
      .where('id = :id', { id })
      .andWhere('processing_status = :from', {
        from: VideoProcessingStatus.PROCESSING,
      })
      .execute();
    return result.affected === 1;
  }

  /** Transition 3 (`processing → ready`), guarded by the job's attempt. */
  async markReady(
    id: string,
    attempt: number,
    metadata: VideoReadyMetadata,
    keys: VideoOutputKeys,
  ): Promise<boolean> {
    const result = await this.videoRepository
      .createQueryBuilder()
      .update(Video)
      .set({
        processing_status: VideoProcessingStatus.READY,
        processing_error_code: null,
        duration_seconds: metadata.durationSeconds,
        width: metadata.width,
        height: metadata.height,
        video_codec: metadata.videoCodec,
        audio_codec: metadata.audioCodec,
        container_format: metadata.containerFormat,
        bit_rate: metadata.bitRate,
        playback_key: keys.playbackKey,
        thumbnail_key: keys.thumbnailKey,
      })
      .where('id = :id', { id })
      .andWhere('processing_status = :from', {
        from: VideoProcessingStatus.PROCESSING,
      })
      .andWhere('processing_attempt = :attempt', { attempt })
      .execute();
    return result.affected === 1;
  }

  /** Transition 4 (`processing → failed`) applied by the worker. */
  async markFailed(
    id: string,
    attempt: number,
    code: ProcessingFailureCode,
  ): Promise<boolean> {
    const result = await this.videoRepository
      .createQueryBuilder()
      .update(Video)
      .set({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: code,
      })
      .where('id = :id', { id })
      .andWhere('processing_status = :from', {
        from: VideoProcessingStatus.PROCESSING,
      })
      .andWhere('processing_attempt = :attempt', { attempt })
      .execute();
    return result.affected === 1;
  }
}

/** PostgreSQL `UPDATE … RETURNING` rows come back in `raw`. */
function returnedAttempt(result: UpdateResult): number | null {
  const rows = result.raw as { processing_attempt: number }[];
  return rows.length === 1 ? rows[0].processing_attempt : null;
}
