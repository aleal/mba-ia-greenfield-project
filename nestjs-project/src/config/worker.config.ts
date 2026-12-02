import { registerAs } from '@nestjs/config';

export default registerAs('worker', () => ({
  scratchDir: process.env.WORKER_SCRATCH_DIR as string,
  inputUrlTtlSeconds: parseInt(
    process.env.WORKER_INPUT_URL_TTL_SECONDS || '21600',
    10,
  ),
}));
