import type { Queue } from 'bullmq';

/**
 * BullMQ key prefix unique to this test run, so test queues never share Redis
 * keys with the application (`bull:` prefix) nor with another run.
 */
export const TEST_QUEUE_PREFIX = `test-${process.pid}-${Date.now()}`;

/** Redis connection for tests — the Compose `redis` service. */
export function testRedisConnection(): { host: string; port: number } {
  return {
    host: process.env.REDIS_HOST ?? 'redis',
    port: Number(process.env.REDIS_PORT ?? 6379),
  };
}

/** Redis address with nothing listening: simulates Redis being down. */
export const UNREACHABLE_REDIS = { host: 'unreachable-host', port: 9 } as const;

/** Wipes every job of the queue (including active ones); use in `beforeEach`. */
export async function obliterateQueue(queue: Queue): Promise<void> {
  await queue.obliterate({ force: true });
}
