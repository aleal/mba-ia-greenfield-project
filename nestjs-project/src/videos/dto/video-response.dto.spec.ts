import {
  type Video,
  VideoProcessingErrorCode,
  VideoProcessingStatus,
} from '../entities/video.entity';
import { toVideoResponse } from './video-response.dto';

const CREATED_AT = new Date('2026-12-01T10:00:00Z');
const UPDATED_AT = new Date('2026-12-01T10:05:00Z');

const METADATA_KEYS = [
  'durationSeconds',
  'width',
  'height',
  'videoCodec',
  'audioCodec',
  'containerFormat',
  'bitRate',
  'sizeBytes',
];

function video(overrides: Partial<Video> = {}): Video {
  return {
    id: '7d0f6c1e-7f0a-4a52-9a43-0c1d1f1a2b3c',
    slug: 'abcdefghijk',
    channel_id: 'channel-1',
    title: 'Meu vídeo',
    processing_status: VideoProcessingStatus.DRAFT,
    processing_error_code: null,
    processing_attempt: 0,
    upload_id: 'upload-1',
    declared_size_bytes: 1000,
    size_bytes: null,
    original_key: 'videos/x/original',
    playback_key: null,
    thumbnail_key: null,
    duration_seconds: null,
    width: null,
    height: null,
    video_codec: null,
    audio_codec: null,
    container_format: null,
    bit_rate: null,
    created_at: CREATED_AT,
    updated_at: UPDATED_AT,
    ...overrides,
  } as Video;
}

describe('toVideoResponse', () => {
  it('should expose only the base fields for a draft', () => {
    expect(toVideoResponse(video())).toEqual({
      id: '7d0f6c1e-7f0a-4a52-9a43-0c1d1f1a2b3c',
      slug: 'abcdefghijk',
      title: 'Meu vídeo',
      processingStatus: 'draft',
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
  });

  it('should never expose internal fields such as uploadId or storage keys', () => {
    const response = toVideoResponse(
      video({ processing_status: VideoProcessingStatus.READY, size_bytes: 1 }),
    );

    for (const key of [
      'uploadId',
      'upload_id',
      'originalKey',
      'playbackKey',
      'channelId',
    ]) {
      expect(response).not.toHaveProperty(key);
    }
  });

  it('should include processingErrorCode and no metadata for a failed video', () => {
    const response = toVideoResponse(
      video({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: VideoProcessingErrorCode.INVALID_CONTENT,
        size_bytes: 1000,
      }),
    );

    expect(response.processingErrorCode).toBe('INVALID_CONTENT');
    for (const key of METADATA_KEYS) expect(response).not.toHaveProperty(key);
  });

  it('should omit processingErrorCode and metadata while processing', () => {
    const response = toVideoResponse(
      video({
        processing_status: VideoProcessingStatus.PROCESSING,
        size_bytes: 1000,
      }),
    );

    expect(response).not.toHaveProperty('processingErrorCode');
    for (const key of METADATA_KEYS) expect(response).not.toHaveProperty(key);
  });

  it('should include numeric metadata for a ready video', () => {
    const response = toVideoResponse(
      video({
        processing_status: VideoProcessingStatus.READY,
        size_bytes: 10737418240,
        duration_seconds: 2.5,
        width: 1920,
        height: 1080,
        video_codec: 'h264',
        audio_codec: 'aac',
        container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
        bit_rate: 4500000,
      }),
    );

    expect(response).toMatchObject({
      durationSeconds: 2.5,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      audioCodec: 'aac',
      containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
      bitRate: 4500000,
      sizeBytes: 10737418240,
    });
    expect(response).not.toHaveProperty('processingErrorCode');
  });

  it('should send audioCodec and bitRate as null in ready when absent', () => {
    const response = toVideoResponse(
      video({
        processing_status: VideoProcessingStatus.READY,
        size_bytes: 1000,
        duration_seconds: 2,
        width: 320,
        height: 180,
        video_codec: 'h264',
        audio_codec: null,
        container_format: 'matroska,webm',
        bit_rate: null,
      }),
    );

    expect(response).toHaveProperty('audioCodec', null);
    expect(response).toHaveProperty('bitRate', null);
  });
});
