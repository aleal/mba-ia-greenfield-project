import type { VideoReadyMetadata } from '../../videos/video-state.service';
import { VideoProcessingErrorCode } from '../../videos/entities/video.entity';
import type { FfprobeResult, FfprobeStream } from './ffprobe';

/** `format_name` values accepted, literal as ffprobe prints them (TD-13). */
export const ACCEPTED_FORMAT_NAMES: readonly string[] = [
  'mov,mp4,m4a,3gp,3g2,mj2',
  'matroska,webm',
];

export type ProbeRejectionCode =
  | typeof VideoProcessingErrorCode.UNSUPPORTED_FORMAT
  | typeof VideoProcessingErrorCode.NO_VIDEO_STREAM;

export interface ProbeAccepted {
  accepted: true;
  /** Absolute `index` of the first video stream that is not cover art. */
  idxVideo: number;
  /** Absolute `index` of the first audio stream, or `null`. */
  idxAudio: number | null;
  metadata: VideoReadyMetadata;
}

export interface ProbeRejected {
  accepted: false;
  code: ProbeRejectionCode;
}

export type ProbeAnalysis = ProbeAccepted | ProbeRejected;

function isRealVideo(stream: FfprobeStream): boolean {
  return (
    stream.codec_type === 'video' &&
    (stream.disposition?.attached_pic ?? 0) === 0
  );
}

function toIntegerOrNull(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Accepts or permanently rejects a probe. The same rule that rejects
 * (`NO_VIDEO_STREAM`) picks the streams that ffmpeg maps later.
 */
export function analyzeProbe(probe: FfprobeResult): ProbeAnalysis {
  const formatName = probe.format?.format_name;
  if (formatName === undefined || !ACCEPTED_FORMAT_NAMES.includes(formatName)) {
    return {
      accepted: false,
      code: VideoProcessingErrorCode.UNSUPPORTED_FORMAT,
    };
  }

  const streams = probe.streams ?? [];
  const video = streams.find(isRealVideo);
  const duration = Number(probe.format?.duration);
  if (
    video === undefined ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    video.width === undefined ||
    video.height === undefined ||
    video.codec_name === undefined
  ) {
    return { accepted: false, code: VideoProcessingErrorCode.NO_VIDEO_STREAM };
  }
  const audio = streams.find((s) => s.codec_type === 'audio');

  return {
    accepted: true,
    idxVideo: video.index,
    idxAudio: audio?.index ?? null,
    metadata: {
      durationSeconds: duration,
      width: video.width,
      height: video.height,
      videoCodec: video.codec_name,
      audioCodec: audio?.codec_name ?? null,
      containerFormat: formatName,
      bitRate: toIntegerOrNull(probe.format?.bit_rate),
    },
  };
}
