import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Largest ffprobe JSON accepted on stdout (default 1 MiB is too tight). */
const FFPROBE_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/** Subset of the ffprobe JSON (`-show_format -show_streams`) the worker reads. */
export interface FfprobeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
}

export interface FfprobeFormat {
  format_name?: string;
  duration?: string;
  bit_rate?: string;
}

export interface FfprobeResult {
  format?: FfprobeFormat;
  streams?: FfprobeStream[];
}

/** ffprobe exited with a non-zero code or did not print valid JSON. */
export class FfprobeFailedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = FfprobeFailedError.name;
  }
}

/**
 * Probes `url` (internal presigned HTTP URL — ffprobe reads it with `Range`
 * requests, never via `pipe:0`). Asynchronous `execFile`, no shell.
 */
export async function probe(url: string): Promise<FfprobeResult> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        url,
      ],
      { maxBuffer: FFPROBE_MAX_BUFFER_BYTES },
    ));
  } catch (error) {
    throw new FfprobeFailedError('ffprobe exited with an error', {
      cause: error,
    });
  }
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new TypeError('ffprobe output is not a JSON object');
    }
    return parsed as FfprobeResult;
  } catch (error) {
    throw new FfprobeFailedError('ffprobe printed invalid JSON', {
      cause: error,
    });
  }
}
