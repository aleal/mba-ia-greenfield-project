import type { JobsOptions } from 'bullmq';

/** Queue shared by the API (producer) and the worker (consumer). */
export const VIDEO_PROCESSING_QUEUE = 'video-processing';

/** Job name. */
export const VIDEO_PROCESSING_JOB = 'process';

/** Job payload: `attempt` is the video's `processing_attempt`. */
export interface VideoProcessingJobData {
  videoId: string;
  attempt: number;
}

/**
 * Retries with exponential backoff (30 s, 60 s). Failed jobs are retained
 * (default `removeOnFail`) and do not block a reprocess, which uses a new id.
 */
export const VIDEO_PROCESSING_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30000 },
} as const satisfies JobsOptions;

/** One job per processing attempt; `-` because BullMQ rejects `:` in ids. */
export function videoProcessingJobId(videoId: string, attempt: number): string {
  return `${videoId}-${attempt}`;
}
