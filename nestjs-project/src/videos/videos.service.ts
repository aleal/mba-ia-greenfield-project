import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ChannelsService } from '../channels/channels.service';
import { EnqueueFailedError } from '../queue/queue.errors';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import {
  InvalidMultipartPartsError,
  MultipartUploadNotFoundError,
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from '../storage/storage.errors';
import {
  type PresignedUploadParts,
  type PresignedUrl,
  StoragePresignerService,
} from '../storage/storage-presigner.service';
import {
  type CompletedPart,
  type ObjectHead,
  StorageService,
  type UploadedPart,
} from '../storage/storage.service';
import {
  CONTAINER_SIGNATURE_HEAD_BYTES,
  detectContainer,
} from './container-signature.util';
import type { CreateVideoDto } from './dto/create-video.dto';
import type { InitiateVideoResponse } from './dto/initiate-video-response.dto';
import { toVideoResponse, type VideoResponse } from './dto/video-response.dto';
import {
  type Video,
  VideoProcessingErrorCode,
  VideoProcessingStatus,
} from './entities/video.entity';
import {
  InvalidContentException,
  InvalidSizeException,
  InvalidUploadPartsException,
  PartNumberOutOfRangeException,
  QueueUnavailableException,
  StorageUnavailableException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotInUploadException,
  VideoNotReadyException,
  VideoNotReprocessableException,
} from './exceptions/video.exceptions';
import { VideoSlugConflictError } from './video-state.errors';
import {
  type DraftRejectionCode,
  VideoStateService,
} from './video-state.service';
import { generateVideoSlug } from './video-slug.util';
import {
  MAX_SLUG_ATTEMPTS,
  MAX_VIDEO_SIZE_BYTES,
  originalKeyFor,
  totalPartsFor,
  UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';

/**
 * Outcome of the storage phase of the complete: the object is assembled at
 * `original_key` and its real size read; `rejected` carries the permanent
 * rejection code. The video row is never touched by this phase.
 */
export type CompleteStorageVerdict =
  | { outcome: 'accepted'; sizeBytes: number }
  | { outcome: 'rejected'; code: DraftRejectionCode; sizeBytes: number };

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    private readonly channelsService: ChannelsService,
    private readonly videoState: VideoStateService,
    private readonly storage: StorageService,
    private readonly presigner: StoragePresignerService,
    private readonly producer: VideoProcessingProducer,
  ) {}

  /**
   * Pre-registers the video as `draft` and opens the multipart upload. The
   * storage call happens before the insert, so a storage failure leaves no
   * row behind.
   */
  async initiate(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<InitiateVideoResponse> {
    const channelId = await this.channelIdOf(userId);
    const id = randomUUID();
    const originalKey = originalKeyFor(id);

    const uploadId = await this.withStorage(
      () => this.storage.createMultipartUpload(originalKey, dto.contentType),
      { videoId: id, key: originalKey },
    );

    const video = await this.insertDraft({
      id,
      channelId,
      title: dto.title,
      uploadId,
      declaredSizeBytes: dto.sizeBytes,
      originalKey,
    });

    return {
      video: toVideoResponse(video),
      upload: {
        partSizeBytes: UPLOAD_PART_SIZE_BYTES,
        totalParts: totalPartsFor(dto.sizeBytes),
      },
    };
  }

  /**
   * The caller's video by slug. A missing slug and a slug of another channel
   * produce the same `VideoNotFoundException`, so existence is not revealed.
   */
  async getOwned(userId: string, slug: string): Promise<Video> {
    const channel = await this.channelsService.findByUserId(userId);
    const video = channel
      ? await this.videoState.findOwnedBySlug(channel.id, slug)
      : null;
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  /** Owner view of the video status and metadata. */
  async getStatus(userId: string, slug: string): Promise<VideoResponse> {
    return toVideoResponse(await this.getOwned(userId, slug));
  }

  /** Upload-session routes only accept a `draft` video. */
  assertInUpload(video: Video): void {
    if (video.processing_status !== VideoProcessingStatus.DRAFT) {
      throw new VideoNotInUploadException();
    }
  }

  /**
   * Resolves a `NoSuchUpload` (rule IC-6). Re-reads the video: out of `draft`
   * → `VideoNotInUploadException`; still `draft` → `HeadObject` of the
   * original: absent → `UploadExpiredException` (the video stays `draft`);
   * present → the upload was consumed by a concurrent complete, returned as
   * the object head (the parts listing and part URLs turn it into
   * `VideoNotInUploadException`; the complete resumes from it). A failing
   * `HeadObject` → `StorageUnavailableException`.
   */
  async resolveMissingUpload(video: Video): Promise<ObjectHead> {
    const current = await this.videoState.findById(video.id);
    if (!current) throw new VideoNotFoundException();
    this.assertInUpload(current);
    try {
      return await this.storage.headObject(current.original_key);
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) {
        throw new UploadExpiredException();
      }
      return this.rethrowStorageFailure(err, current);
    }
  }

  /** Parts already stored for the caller's `draft` (every ListParts page). */
  async listUploadedParts(
    userId: string,
    slug: string,
  ): Promise<UploadedPart[]> {
    const video = await this.getOwned(userId, slug);
    this.assertInUpload(video);
    try {
      return await this.storage.listParts(video.original_key, video.upload_id);
    } catch (err) {
      if (err instanceof MultipartUploadNotFoundError) {
        await this.resolveMissingUpload(video);
        throw new VideoNotInUploadException();
      }
      return this.rethrowStorageFailure(err, video);
    }
  }

  /**
   * Presigned public `UploadPart` URLs for the caller's `draft`. Order of the
   * checks: ownership → `draft` → part numbers within `totalParts` → the
   * upload is still alive in storage (`ListParts` with `MaxParts: 1`, rule
   * IC-6 on `NoSuchUpload`) → sign with the public presigner.
   */
  async getPartUrls(
    userId: string,
    slug: string,
    partNumbers: number[],
  ): Promise<PresignedUploadParts> {
    const video = await this.getOwned(userId, slug);
    this.assertInUpload(video);

    const totalParts = totalPartsFor(video.declared_size_bytes);
    const outOfRange = partNumbers.filter((n) => n > totalParts);
    if (outOfRange.length > 0) {
      throw new PartNumberOutOfRangeException(totalParts);
    }

    try {
      await this.storage.probeUpload(video.original_key, video.upload_id);
    } catch (err) {
      if (err instanceof MultipartUploadNotFoundError) {
        await this.resolveMissingUpload(video);
        throw new VideoNotInUploadException();
      }
      return this.rethrowStorageFailure(err, video);
    }

    return this.withStorage(
      () =>
        this.presigner.presignUploadParts(
          video.original_key,
          video.upload_id,
          partNumbers,
        ),
      { videoId: video.id, key: video.original_key },
    );
  }

  /**
   * First half of the complete, in the fixed order of TD-02: assemble the
   * object (`CompleteMultipartUpload`) → real size (`HeadObject`) → container
   * signature (first 4 KB). A `NoSuchUpload` goes through rule IC-6; when the
   * original is already assembled (the upload was consumed outside this
   * call) the phase resumes from the size check and the `parts` list is
   * ignored. Never changes the video row.
   */
  async runCompleteStoragePhase(
    video: Video,
    parts: CompletedPart[],
  ): Promise<CompleteStorageVerdict> {
    let head: ObjectHead | undefined;
    try {
      await this.storage.completeMultipartUpload(
        video.original_key,
        video.upload_id,
        parts,
      );
    } catch (err) {
      if (err instanceof InvalidMultipartPartsError) {
        throw new InvalidUploadPartsException();
      }
      if (!(err instanceof MultipartUploadNotFoundError)) {
        return this.rethrowStorageFailure(err, video);
      }
      head = await this.resolveMissingUpload(video);
    }

    head ??= await this.readOriginal(video, () =>
      this.storage.headObject(video.original_key),
    );
    if (
      head.sizeBytes > MAX_VIDEO_SIZE_BYTES ||
      head.sizeBytes !== video.declared_size_bytes
    ) {
      return {
        outcome: 'rejected',
        code: VideoProcessingErrorCode.INVALID_SIZE,
        sizeBytes: head.sizeBytes,
      };
    }

    const signature = await this.readOriginal(video, () =>
      this.storage.readRange(
        video.original_key,
        0,
        CONTAINER_SIGNATURE_HEAD_BYTES - 1,
      ),
    );
    if (detectContainer(signature) === null) {
      return {
        outcome: 'rejected',
        code: VideoProcessingErrorCode.INVALID_CONTENT,
        sizeBytes: head.sizeBytes,
      };
    }
    return { outcome: 'accepted', sizeBytes: head.sizeBytes };
  }

  /**
   * Closes the upload: storage phase, then the state transition. Rejection
   * (fixed order) → `draft → failed` with the code → best-effort delete of
   * the original → 422. Acceptance → `draft → processing` → enqueue of
   * `{videoId}-{n}`, compensated on failure. A lost conditional update means
   * a concurrent complete won → `VideoNotInUploadException`.
   */
  async complete(
    userId: string,
    slug: string,
    parts: CompletedPart[],
  ): Promise<VideoResponse> {
    const video = await this.getOwned(userId, slug);
    this.assertInUpload(video);

    const verdict = await this.runCompleteStoragePhase(video, parts);
    if (verdict.outcome === 'rejected') {
      return this.rejectUpload(video, verdict.code, verdict.sizeBytes);
    }

    const attempt = await this.videoState.startProcessingFromDraft(
      video.id,
      verdict.sizeBytes,
    );
    if (attempt === null) throw new VideoNotInUploadException();
    await this.enqueueProcessing(video.id, attempt);
    return this.currentResponse(video.id);
  }

  /**
   * Re-enqueues a video that failed with `PROCESSING_ERROR` (transition 5),
   * as job `{videoId}-{n}` with the incremented attempt. Not eligible —
   * including the loser of a concurrent call → `VideoNotReprocessableException`.
   * A failed enqueue is compensated back to `failed` + `PROCESSING_ERROR`
   * (the attempt is not reverted), so the video stays reprocessable.
   */
  async reprocess(userId: string, slug: string): Promise<VideoResponse> {
    const video = await this.getOwned(userId, slug);
    const attempt = await this.videoState.startReprocessing(video.id);
    if (attempt === null) throw new VideoNotReprocessableException();
    await this.enqueueProcessing(video.id, attempt);
    return this.currentResponse(video.id);
  }

  /**
   * Short-lived public URL of the normalized `playback.mp4` for streaming
   * (`Range` supported by storage). Only for the owner's `ready` video.
   */
  async getPlaybackUrl(userId: string, slug: string): Promise<PresignedUrl> {
    const video = await this.getOwnedReady(userId, slug);
    return this.presigner.presignDelivery(video.playback_key as string);
  }

  /**
   * Short-lived public URL that downloads the normalized `playback.mp4` as
   * an attachment named `{slug}.mp4` (the original is not served). Only for
   * the owner's `ready` video.
   */
  async getDownloadUrl(userId: string, slug: string): Promise<PresignedUrl> {
    const video = await this.getOwnedReady(userId, slug);
    return this.presigner.presignDelivery(video.playback_key as string, {
      downloadFilename: `${video.slug}.mp4`,
    });
  }

  /** The caller's video, required to be `ready` (delivery routes). */
  private async getOwnedReady(userId: string, slug: string): Promise<Video> {
    const video = await this.getOwned(userId, slug);
    if (video.processing_status !== VideoProcessingStatus.READY) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  /**
   * Transition 2, then the best-effort delete of the original. The request
   * always ends with the rejection exception; a failed delete only goes to
   * the log (the object is left orphaned).
   */
  private async rejectUpload(
    video: Video,
    code: DraftRejectionCode,
    sizeBytes: number,
  ): Promise<never> {
    const rejected = await this.videoState.rejectDraft(
      video.id,
      code,
      sizeBytes,
    );
    if (!rejected) throw new VideoNotInUploadException();

    const rejection =
      code === VideoProcessingErrorCode.INVALID_SIZE
        ? new InvalidSizeException()
        : new InvalidContentException();
    try {
      await this.storage.deleteObject(video.original_key);
    } catch (err) {
      this.logger.error(
        `Failed to delete the rejected original (video ${video.id}, key ${video.original_key})`,
        err instanceof Error ? err.stack : String(err),
      );
      throw rejection;
    }
    throw rejection;
  }

  /**
   * Adds the processing job for `attempt`. On `EnqueueFailedError` the video
   * goes back to `failed` + `PROCESSING_ERROR` (recoverable by reprocess) and
   * the caller gets `QueueUnavailableException`.
   */
  private async enqueueProcessing(
    videoId: string,
    attempt: number,
  ): Promise<void> {
    try {
      await this.producer.enqueue(videoId, attempt);
    } catch (err) {
      if (!(err instanceof EnqueueFailedError)) throw err;
      this.logger.error(
        `Enqueue failed (video ${videoId}, attempt ${attempt}), compensating`,
        err.cause instanceof Error ? err.cause.stack : String(err.cause),
      );
      await this.videoState.compensateEnqueueFailure(videoId);
      throw new QueueUnavailableException();
    }
  }

  /** `VideoResponse` of the row as it is now (after a transition). */
  private async currentResponse(videoId: string): Promise<VideoResponse> {
    const current = await this.videoState.findById(videoId);
    if (!current) throw new VideoNotFoundException();
    return toVideoResponse(current);
  }

  /**
   * Reads the assembled original. The object vanishing between steps means a
   * concurrent complete rejected and deleted it: re-read the video — out of
   * `draft` → `VideoNotInUploadException`, still `draft` →
   * `UploadExpiredException`. Other storage failures → 503.
   */
  private async readOriginal<T>(
    video: Video,
    read: () => Promise<T>,
  ): Promise<T> {
    try {
      return await read();
    } catch (err) {
      if (!(err instanceof StorageObjectNotFoundError)) {
        return this.rethrowStorageFailure(err, video);
      }
      const current = await this.videoState.findById(video.id);
      if (!current) throw new VideoNotFoundException();
      this.assertInUpload(current);
      throw new UploadExpiredException();
    }
  }

  /** The authenticated user's channel id (1:1, created at registration). */
  private async channelIdOf(userId: string): Promise<string> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new Error(`Authenticated user ${userId} has no channel`);
    }
    return channel.id;
  }

  /** Retries slug collisions with a fresh slug and the same id. */
  private async insertDraft(
    input: Omit<Parameters<VideoStateService['createDraft']>[0], 'slug'>,
  ): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videoState.createDraft({
          ...input,
          slug: generateVideoSlug(),
        });
      } catch (err) {
        if (!(err instanceof VideoSlugConflictError)) throw err;
        if (attempt >= MAX_SLUG_ATTEMPTS) throw err;
        this.logger.warn(
          `Slug collision for video ${input.id} (attempt ${attempt}), retrying`,
        );
      }
    }
  }

  /**
   * Runs a storage call, converting `StorageUnavailableError` into the
   * client-facing `StorageUnavailableException`; the detail stays in the log.
   */
  private async withStorage<T>(
    operation: () => Promise<T>,
    context: { videoId: string; key: string },
  ): Promise<T> {
    try {
      return await operation();
    } catch (err) {
      return this.rethrowStorageFailure(err, {
        id: context.videoId,
        original_key: context.key,
      });
    }
  }

  /**
   * `StorageUnavailableError` → logged (video id + key, original error) and
   * rethrown as `StorageUnavailableException`; anything else propagates.
   */
  private rethrowStorageFailure(
    err: unknown,
    video: Pick<Video, 'id' | 'original_key'>,
  ): never {
    if (err instanceof StorageUnavailableError) {
      this.logger.error(
        `Storage unavailable (video ${video.id}, key ${video.original_key})`,
        err.cause instanceof Error ? err.cause.stack : String(err.cause),
      );
      throw new StorageUnavailableException();
    }
    throw err;
  }
}
