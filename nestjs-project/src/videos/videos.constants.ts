/** Fixed multipart part size handed to the client (64 MiB). */
export const UPLOAD_PART_SIZE_BYTES = 67108864;

/** Largest accepted upload (10 GiB). */
export const MAX_VIDEO_SIZE_BYTES = 10737418240;

/** Accepted `fileName` extensions (compared case-insensitively). */
export const ALLOWED_VIDEO_EXTENSIONS = [
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
] as const;

/** Accepted `contentType` values (independent of the extension). */
export const ALLOWED_VIDEO_CONTENT_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
] as const;

export const VIDEO_TITLE_MAX_LENGTH = 100;

/** Most part URLs signed by one `part-urls` request. */
/** Highest part number S3 accepts in a multipart upload. */
export const MAX_UPLOAD_PART_NUMBER = 10000;

export const MAX_PART_URLS_PER_REQUEST = 100;

/** Slug collisions tolerated before the initiate gives up. */
export const MAX_SLUG_ATTEMPTS = 5;

/** Storage key of the uploaded original, derived from the internal id. */
export function originalKeyFor(videoId: string): string {
  return `videos/${videoId}/original`;
}

/** Storage key of the normalized playback file written by the worker. */
export function playbackKeyFor(videoId: string): string {
  return `videos/${videoId}/playback.mp4`;
}

/** Storage key of the thumbnail written by the worker. */
export function thumbnailKeyFor(videoId: string): string {
  return `videos/${videoId}/thumbnail.jpg`;
}

/** Number of parts for a declared size: `ceil(size / UPLOAD_PART_SIZE_BYTES)`. */
export function totalPartsFor(sizeBytes: number): number {
  return Math.ceil(sizeBytes / UPLOAD_PART_SIZE_BYTES);
}
