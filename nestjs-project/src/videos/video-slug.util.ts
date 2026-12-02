import { randomBytes } from 'node:crypto';

/** 8 random bytes encode to exactly 11 base64url characters (no padding). */
const SLUG_RANDOM_BYTES = 8;

/** Public, non-enumerable video identifier: 11 random base64url characters. */
export function generateVideoSlug(): string {
  return randomBytes(SLUG_RANDOM_BYTES).toString('base64url');
}
