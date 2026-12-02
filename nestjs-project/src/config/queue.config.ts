import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  connection: {
    host: process.env.REDIS_HOST || 'redis',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
  },
  enqueueTimeoutMs: parseInt(
    process.env.QUEUE_ENQUEUE_TIMEOUT_MS || '5000',
    10,
  ),
}));
