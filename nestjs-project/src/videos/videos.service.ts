import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ChannelsService } from '../channels/channels.service';
import {
  MultipartUploadNotFoundError,
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from '../storage/storage.errors';
import {
  type PresignedUploadParts,
  StoragePresignerService,
} from '../storage/storage-presigner.service';
import {
  type ObjectHead,
  StorageService,
  type UploadedPart,
} from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import type { InitiateVideoResponse } from './dto/initiate-video-response.dto';
import { toVideoResponse, type VideoResponse } from './dto/video-response.dto';
import { type Video, VideoProcessingStatus } from './entities/video.entity';
import {
  StorageUnavailableException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotInUploadException,
} from './exceptions/video.exceptions';
import { VideoSlugConflictError } from './video-state.errors';
import { VideoStateService } from './video-state.service';
import { generateVideoSlug } from './video-slug.util';
import {
  MAX_SLUG_ATTEMPTS,
  originalKeyFor,
  totalPartsFor,
  UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    private readonly channelsService: ChannelsService,
    private readonly videoState: VideoStateService,
    private readonly storage: StorageService,
    private readonly presigner: StoragePresignerService,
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
      // Request validation that depends on the stored video; answered as the
      // standard 400 VALIDATION_ERROR by the existing validation filter.
      throw new BadRequestException([
        `partNumbers must be at most ${totalParts} (totalParts of the video)`,
      ]);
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
