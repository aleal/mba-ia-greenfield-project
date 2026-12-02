/** Redis address of the queue (`queue.connection` config). */
export interface RedisAddress {
  host: string;
  port: number;
}

/** Connection of the API's `Queue` (producer). */
export interface ProducerRedisConnection extends RedisAddress {
  enableOfflineQueue: false;
}

/** Connection of the worker's `Worker` (consumer). */
export interface ConsumerRedisConnection extends RedisAddress {
  maxRetriesPerRequest: null;
  enableOfflineQueue: true;
}

/**
 * Producer: fails fast while Redis is down instead of buffering commands until
 * it reconnects, so `POST /videos/:slug/upload/complete` can answer 503.
 */
export function producerRedisConnection(
  address: RedisAddress,
): ProducerRedisConnection {
  return { ...address, enableOfflineQueue: false };
}

/**
 * Consumer: BullMQ's recommendation for workers — no cap on per-command
 * retries and the ioredis offline queue on, so the worker waits for Redis to
 * come back. With the offline queue off, every command of the worker's run
 * loop fails synchronously while Redis is down, the loop spins and starves the
 * event loop, and the reconnect timer never fires.
 */
export function consumerRedisConnection(
  address: RedisAddress,
): ConsumerRedisConnection {
  return { ...address, maxRetriesPerRequest: null, enableOfflineQueue: true };
}
