/**
 * The generated slug already exists (unique violation on `videos.slug`).
 * The caller generates a new slug and retries the insert with the same id.
 */
export class VideoSlugConflictError extends Error {
  constructor(readonly slug: string) {
    super(`Video slug already taken: ${slug}`);
    this.name = 'VideoSlugConflictError';
  }
}
