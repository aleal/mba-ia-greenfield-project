import { ConfigModule, type ConfigType } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import queueConfig from './queue.config';
import storageConfig from './storage.config';
import workerConfig from './worker.config';

const KEYS = [
  'S3_ENDPOINT',
  'S3_PUBLIC_ENDPOINT',
  'S3_REGION',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_BUCKET',
  'S3_FORCE_PATH_STYLE',
  'UPLOAD_PART_URL_TTL_SECONDS',
  'DELIVERY_URL_TTL_SECONDS',
  'REDIS_HOST',
  'REDIS_PORT',
  'QUEUE_ENQUEUE_TIMEOUT_MS',
  'WORKER_SCRATCH_DIR',
  'WORKER_INPUT_URL_TTL_SECONDS',
] as const;

const loadConfigs = async (
  env: Partial<Record<(typeof KEYS)[number], string>>,
) => {
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, env);

  const module = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        ignoreEnvFile: true,
        load: [storageConfig, queueConfig, workerConfig],
      }),
    ],
  }).compile();

  const configs = {
    storage: module.get<ConfigType<typeof storageConfig>>(storageConfig.KEY),
    queue: module.get<ConfigType<typeof queueConfig>>(queueConfig.KEY),
    worker: module.get<ConfigType<typeof workerConfig>>(workerConfig.KEY),
  };
  await module.close();
  return configs;
};

describe('video infrastructure configs', () => {
  const original = { ...process.env };

  afterEach(() => {
    for (const key of KEYS) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  it('should parse storage values into typed fields', async () => {
    const { storage } = await loadConfigs({
      S3_ENDPOINT: 'http://minio:9000',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'access',
      S3_SECRET_ACCESS_KEY: 'secret',
      S3_BUCKET: 'streamtube-videos',
      S3_FORCE_PATH_STYLE: 'true',
      UPLOAD_PART_URL_TTL_SECONDS: '120',
      DELIVERY_URL_TTL_SECONDS: '900',
    });

    expect(storage).toEqual({
      endpoint: 'http://minio:9000',
      publicEndpoint: 'http://localhost:9000',
      region: 'us-east-1',
      accessKeyId: 'access',
      secretAccessKey: 'secret',
      bucket: 'streamtube-videos',
      forcePathStyle: true,
      uploadPartUrlTtlSeconds: 120,
      deliveryUrlTtlSeconds: 900,
    });
  });

  it('should resolve forcePathStyle to false when S3_FORCE_PATH_STYLE=false', async () => {
    const { storage } = await loadConfigs({ S3_FORCE_PATH_STYLE: 'false' });
    expect(storage.forcePathStyle).toBe(false);
  });

  it('should apply storage TTL defaults when unset', async () => {
    const { storage } = await loadConfigs({});
    expect(storage.uploadPartUrlTtlSeconds).toBe(3600);
    expect(storage.deliveryUrlTtlSeconds).toBe(3600);
  });

  it('should parse queue connection and enqueue timeout as numbers', async () => {
    const { queue } = await loadConfigs({
      REDIS_HOST: 'redis-alt',
      REDIS_PORT: '6380',
      QUEUE_ENQUEUE_TIMEOUT_MS: '1500',
    });
    expect(queue).toEqual({
      connection: { host: 'redis-alt', port: 6380 },
      enqueueTimeoutMs: 1500,
    });
  });

  it('should default the queue to the redis Compose service and 5000 ms', async () => {
    const { queue } = await loadConfigs({});
    expect(queue).toEqual({
      connection: { host: 'redis', port: 6379 },
      enqueueTimeoutMs: 5000,
    });
  });

  it('should parse worker values and default the input URL TTL to 21600', async () => {
    const { worker } = await loadConfigs({
      WORKER_SCRATCH_DIR: '/var/lib/streamtube/scratch',
    });
    expect(worker).toEqual({
      scratchDir: '/var/lib/streamtube/scratch',
      inputUrlTtlSeconds: 21600,
    });
  });

  it('should parse WORKER_INPUT_URL_TTL_SECONDS as a number', async () => {
    const { worker } = await loadConfigs({
      WORKER_INPUT_URL_TTL_SECONDS: '7200',
    });
    expect(worker.inputUrlTtlSeconds).toBe(7200);
  });
});
