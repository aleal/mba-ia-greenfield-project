import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import {
  playbackArgs,
  thumbnailArgs,
  type MediaSelection,
} from './ffmpeg-args';

const execFileAsync = promisify(execFile);

/** ffmpeg exited with a non-zero code — a transient failure (retried). */
export class FfmpegFailedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = FfmpegFailedError.name;
  }
}

/**
 * Runs ffmpeg and checks the output: ffmpeg can exit 0 without writing
 * anything ("Output file is empty, nothing was encoded"), which is a failure.
 */
async function runFfmpeg(
  args: string[],
  outPath: string,
  step: string,
): Promise<void> {
  try {
    await execFileAsync('ffmpeg', args);
  } catch (error) {
    throw new FfmpegFailedError(`ffmpeg failed: ${step}`, { cause: error });
  }
  const size = await stat(outPath).then(
    (s) => s.size,
    () => 0,
  );
  if (size === 0) {
    throw new FfmpegFailedError(`ffmpeg wrote no output: ${step}`);
  }
}

/** Writes the JPEG thumbnail of the chosen video stream to `outPath`. */
export async function extractThumbnail(
  inputUrl: string,
  selection: MediaSelection,
  outPath: string,
): Promise<void> {
  await runFfmpeg(
    thumbnailArgs(inputUrl, selection, outPath),
    outPath,
    'thumbnail',
  );
}

/** Writes the normalized `playback.mp4` to `outPath`. */
export async function buildPlayback(
  inputUrl: string,
  selection: MediaSelection,
  outPath: string,
): Promise<void> {
  await runFfmpeg(
    playbackArgs(inputUrl, selection, outPath),
    outPath,
    'playback',
  );
}
