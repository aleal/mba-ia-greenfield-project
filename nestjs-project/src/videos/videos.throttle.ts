/**
 * Rate limit of every `/videos` route (TD-02 P-2): 120 requests per 60 s on
 * the `default` throttler, overriding the global 10/60 s of phase-02-auth.
 */
export const VIDEOS_THROTTLE = {
  default: { limit: 120, ttl: 60_000 },
} as const;
