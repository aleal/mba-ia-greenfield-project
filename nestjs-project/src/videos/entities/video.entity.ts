import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import { numericTransformer } from '../../common/database/numeric.transformer';

/** Single source of the processing states for the API and the worker. */
export const VideoProcessingStatus = {
  DRAFT: 'draft',
  PROCESSING: 'processing',
  READY: 'ready',
  FAILED: 'failed',
} as const;

export type VideoProcessingStatus =
  (typeof VideoProcessingStatus)[keyof typeof VideoProcessingStatus];

/**
 * Single source of the persisted failure codes. Only `PROCESSING_ERROR` is
 * reprocessable; the others are permanent rejections.
 */
export const VideoProcessingErrorCode = {
  INVALID_CONTENT: 'INVALID_CONTENT',
  INVALID_SIZE: 'INVALID_SIZE',
  UNSUPPORTED_FORMAT: 'UNSUPPORTED_FORMAT',
  NO_VIDEO_STREAM: 'NO_VIDEO_STREAM',
  PROCESSING_ERROR: 'PROCESSING_ERROR',
} as const;

export type VideoProcessingErrorCode =
  (typeof VideoProcessingErrorCode)[keyof typeof VideoProcessingErrorCode];

@Entity('videos')
export class Video {
  /**
   * Assigned by the application before the insert, because `original_key`
   * (which embeds the id) is written in the same insert. Never exposed.
   */
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 11, unique: true })
  slug: string;

  @Column({ type: 'uuid' })
  channel_id: string;

  // Unidirectional on purpose: an inverse `Channel.videos` would force every
  // test DataSource that loads `Channel` to also load `Video`.
  @ManyToOne(() => Channel, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;

  @Column({ type: 'varchar', length: 100 })
  title: string;

  @Column({
    type: 'enum',
    enum: Object.values(VideoProcessingStatus),
    enumName: 'videos_processing_status_enum',
    default: VideoProcessingStatus.DRAFT,
  })
  processing_status: VideoProcessingStatus;

  @Column({ type: 'varchar', nullable: true })
  processing_error_code: VideoProcessingErrorCode | null;

  @Column({ type: 'integer', default: 0 })
  processing_attempt: number;

  @Column({ type: 'varchar' })
  upload_id: string;

  @Column({ type: 'bigint', transformer: numericTransformer })
  declared_size_bytes: number;

  @Column({ type: 'bigint', nullable: true, transformer: numericTransformer })
  size_bytes: number | null;

  @Column({ type: 'varchar' })
  original_key: string;

  @Column({ type: 'varchar', nullable: true })
  playback_key: string | null;

  @Column({ type: 'varchar', nullable: true })
  thumbnail_key: string | null;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 3,
    nullable: true,
    transformer: numericTransformer,
  })
  duration_seconds: number | null;

  @Column({ type: 'integer', nullable: true })
  width: number | null;

  @Column({ type: 'integer', nullable: true })
  height: number | null;

  @Column({ type: 'varchar', nullable: true })
  video_codec: string | null;

  @Column({ type: 'varchar', nullable: true })
  audio_codec: string | null;

  @Column({ type: 'varchar', nullable: true })
  container_format: string | null;

  @Column({ type: 'bigint', nullable: true, transformer: numericTransformer })
  bit_rate: number | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
