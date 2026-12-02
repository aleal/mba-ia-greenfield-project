import { createServer, connect, type Server, type Socket } from 'node:net';
import { hostname } from 'node:os';
import { testRedisConnection } from './queue';

/**
 * TCP proxy in front of the Compose `redis` service that can be taken down and
 * brought back on the same address: from the point of view of a client
 * connected through it, `stop()` + `start()` is a Redis restart (open
 * connections are dropped and new ones are refused while it is down) — a real
 * network failure, without touching the shared `redis` service.
 */
export interface RedisOutageProxy {
  /** Address to give the client under test (this container's hostname). */
  readonly address: { host: string; port: number };
  /** Drops every open connection and refuses new ones ("Redis is down"). */
  stop(): Promise<void>;
  /** Accepts connections again on the same port ("Redis is back"). */
  start(): Promise<void>;
  /** Stops the proxy for good; use in `afterAll`. */
  close(): Promise<void>;
}

export async function createRedisOutageProxy(): Promise<RedisOutageProxy> {
  const upstream = testRedisConnection();
  const sockets = new Set<Socket>();
  let server: Server | null = null;
  let port = 0;

  const listen = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const next = createServer((client) => {
        const redis = connect(upstream.port, upstream.host);
        sockets.add(client);
        sockets.add(redis);
        const drop = (): void => {
          client.destroy();
          redis.destroy();
          sockets.delete(client);
          sockets.delete(redis);
        };
        client.on('error', drop).on('close', drop);
        redis.on('error', drop).on('close', drop);
        client.pipe(redis).pipe(client);
      });
      next.once('error', reject);
      next.listen(port, '0.0.0.0', () => {
        const bound = next.address();
        if (bound !== null && typeof bound === 'object') port = bound.port;
        server = next;
        resolve();
      });
    });

  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      const current = server;
      server = null;
      if (current === null) return resolve();
      // Stop accepting first, then drop what is open, so a client reconnecting
      // in between cannot keep `close()` pending.
      current.close(() => resolve());
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    });

  await listen();
  return {
    address: { host: hostname(), port },
    stop,
    start: listen,
    close: stop,
  };
}
