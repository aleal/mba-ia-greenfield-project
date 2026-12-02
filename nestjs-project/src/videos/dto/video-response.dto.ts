import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  type Video,
  VideoProcessingErrorCode,
  VideoProcessingStatus,
} from '../entities/video.entity';

/**
 * Owner view of a video. Fields that do not apply to the current state are
 * omitted (never sent as `null`): `processingErrorCode` only in `failed`,
 * metadata only in `ready`.
 */
export class VideoResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  slug: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: Object.values(VideoProcessingStatus) })
  processingStatus: VideoProcessingStatus;

  @ApiPropertyOptional({
    enum: Object.values(VideoProcessingErrorCode),
    description: 'Only when `processingStatus` is `failed`.',
  })
  processingErrorCode?: VideoProcessingErrorCode;

  @ApiPropertyOptional({ description: 'Only when `ready`.' })
  durationSeconds?: number;

  @ApiPropertyOptional({ description: 'Only when `ready`.' })
  width?: number;

  @ApiPropertyOptional({ description: 'Only when `ready`.' })
  height?: number;

  @ApiPropertyOptional({ description: 'Only when `ready`.' })
  videoCodec?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Only when `ready`; `null` when the video has no audio.',
  })
  audioCodec?: string | null;

  @ApiPropertyOptional({ description: 'Only when `ready`.' })
  containerFormat?: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Only when `ready`; `null` when not reported by the probe.',
  })
  bitRate?: number | null;

  @ApiPropertyOptional({ description: 'Only when `ready`.' })
  sizeBytes?: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

export function toVideoResponse(video: Video): VideoResponse {
  const response: VideoResponse = {
    id: video.id,
    slug: video.slug,
    title: video.title,
    processingStatus: video.processing_status,
    createdAt: video.created_at,
    updatedAt: video.updated_at,
  };

  if (
    video.processing_status === VideoProcessingStatus.FAILED &&
    video.processing_error_code !== null
  ) {
    response.processingErrorCode = video.processing_error_code;
  }

  if (video.processing_status === VideoProcessingStatus.READY) {
    response.durationSeconds = Number(video.duration_seconds);
    response.width = Number(video.width);
    response.height = Number(video.height);
    response.videoCodec = video.video_codec ?? undefined;
    response.audioCodec = video.audio_codec;
    response.containerFormat = video.container_format ?? undefined;
    response.bitRate = video.bit_rate === null ? null : Number(video.bit_rate);
    response.sizeBytes = Number(video.size_bytes);
  }

  return response;
}
