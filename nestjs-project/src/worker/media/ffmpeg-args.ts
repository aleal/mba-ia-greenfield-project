import type { ProbeAccepted } from './probe-analysis';

/** Streams and metadata the ffmpeg argument builders need from the probe. */
export type MediaSelection = Pick<
  ProbeAccepted,
  'idxVideo' | 'idxAudio' | 'metadata'
>;

/** Thumbnail frame at 10% of the duration (TD-07). */
export const THUMBNAIL_POSITION_RATIO = 0.1;
/** Below this duration the thumbnail is the first frame. */
export const THUMBNAIL_FIRST_FRAME_BELOW_SECONDS = 1;
/** Thumbnail max width; never upscaled, aspect ratio kept (even height). */
export const THUMBNAIL_MAX_WIDTH = 1280;

/** Transcode parameters when the input cannot be remuxed (TD-09). */
export const PLAYBACK_TRANSCODE = {
  VIDEO_CODEC: 'libx264',
  PRESET: 'veryfast',
  CRF: '23',
  AUDIO_CODEC: 'aac',
  AUDIO_BITRATE: '128k',
} as const;

const REMUXABLE_VIDEO_CODEC = 'h264';
const REMUXABLE_AUDIO_CODEC = 'aac';

/** Seek position (seconds) of the thumbnail frame. */
export function thumbnailPositionSeconds(durationSeconds: number): number {
  if (durationSeconds < THUMBNAIL_FIRST_FRAME_BELOW_SECONDS) return 0;
  return Number((durationSeconds * THUMBNAIL_POSITION_RATIO).toFixed(3));
}

/** H.264 video with no audio or AAC audio is copied; anything else is transcoded. */
export function canRemux(selection: MediaSelection): boolean {
  const { videoCodec, audioCodec } = selection.metadata;
  return (
    videoCodec === REMUXABLE_VIDEO_CODEC &&
    (selection.idxAudio === null || audioCodec === REMUXABLE_AUDIO_CODEC)
  );
}

/**
 * One JPEG frame of the chosen video stream. `-ss` before `-i` (input seek,
 * no decoding up to the position); width capped without upscale.
 */
export function thumbnailArgs(
  inputUrl: string,
  selection: MediaSelection,
  outPath: string,
): string[] {
  return [
    '-v',
    'error',
    '-ss',
    String(thumbnailPositionSeconds(selection.metadata.durationSeconds)),
    '-i',
    inputUrl,
    '-map',
    `0:${selection.idxVideo}`,
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
    '-q:v',
    '2',
    '-f',
    'image2',
    '-y',
    outPath,
  ];
}

/**
 * Normalized `playback.mp4`: only the chosen video stream and, when present,
 * the chosen audio stream; remux when possible, otherwise H.264/AAC; always
 * `+faststart` (`moov` before `mdat`) for progressive streaming.
 */
export function playbackArgs(
  inputUrl: string,
  selection: MediaSelection,
  outPath: string,
): string[] {
  const maps = ['-map', `0:${selection.idxVideo}`];
  if (selection.idxAudio !== null) {
    maps.push('-map', `0:${selection.idxAudio}`);
  }
  const codecs = canRemux(selection)
    ? ['-c', 'copy']
    : [
        '-c:v',
        PLAYBACK_TRANSCODE.VIDEO_CODEC,
        '-preset',
        PLAYBACK_TRANSCODE.PRESET,
        '-crf',
        PLAYBACK_TRANSCODE.CRF,
        ...(selection.idxAudio === null
          ? []
          : [
              '-c:a',
              PLAYBACK_TRANSCODE.AUDIO_CODEC,
              '-b:a',
              PLAYBACK_TRANSCODE.AUDIO_BITRATE,
            ]),
      ];
  return [
    '-v',
    'error',
    '-i',
    inputUrl,
    ...maps,
    ...codecs,
    '-movflags',
    '+faststart',
    '-f',
    'mp4',
    '-y',
    outPath,
  ];
}
