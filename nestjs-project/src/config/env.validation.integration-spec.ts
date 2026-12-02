import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  S3_ENDPOINT: 'http://minio:9000',
  S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'access',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET: 'bucket',
  WORKER_SCRATCH_DIR: '/tmp/scratch',
};

const validate = (env: Record<string, string | undefined>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const result = validate({});
    const value = result.value as Record<string, string>;
    expect(result.error).toBeUndefined();
    expect(value.SWAGGER_ENABLED).toBe('false');
  });
});

describe('envValidationSchema — video infrastructure keys', () => {
  it.each([
    'S3_ENDPOINT',
    'S3_PUBLIC_ENDPOINT',
    'S3_REGION',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'S3_BUCKET',
    'WORKER_SCRATCH_DIR',
  ])('should reject the environment when %s is missing', (key) => {
    const { error } = validate({ [key]: undefined });
    expect(error).toBeDefined();
    expect(error!.message).toContain(key);
  });

  it.each(['S3_ENDPOINT', 'S3_PUBLIC_ENDPOINT'])(
    'should reject %s when it is not a URI',
    (key) => {
      const { error } = validate({ [key]: 'not a uri' });
      expect(error).toBeDefined();
      expect(error!.message).toContain(key);
    },
  );

  it('should reject S3_FORCE_PATH_STYLE outside true/false', () => {
    const { error } = validate({ S3_FORCE_PATH_STYLE: 'yes' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('S3_FORCE_PATH_STYLE');
  });

  it.each(['59', '604801'])(
    'should reject UPLOAD_PART_URL_TTL_SECONDS=%s',
    (value) => {
      const { error } = validate({ UPLOAD_PART_URL_TTL_SECONDS: value });
      expect(error).toBeDefined();
      expect(error!.message).toContain('UPLOAD_PART_URL_TTL_SECONDS');
    },
  );

  it.each(['60', '604800'])(
    'should accept UPLOAD_PART_URL_TTL_SECONDS=%s',
    (value) => {
      const { error } = validate({ UPLOAD_PART_URL_TTL_SECONDS: value });
      expect(error).toBeUndefined();
    },
  );

  it.each(['DELIVERY_URL_TTL_SECONDS', 'WORKER_INPUT_URL_TTL_SECONDS'])(
    'should reject %s above the SigV4 ceiling (604801)',
    (key) => {
      const { error } = validate({ [key]: '604801' });
      expect(error).toBeDefined();
      expect(error!.message).toContain(key);
    },
  );

  it.each([
    'DELIVERY_URL_TTL_SECONDS',
    'WORKER_INPUT_URL_TTL_SECONDS',
    'QUEUE_ENQUEUE_TIMEOUT_MS',
  ])('should reject non-positive %s', (key) => {
    const { error } = validate({ [key]: '0' });
    expect(error).toBeDefined();
    expect(error!.message).toContain(key);
  });

  it('should apply defaults for TTLs, enqueue timeout and Redis connection', () => {
    const result = validate({});
    const value = result.value as Record<string, unknown>;
    expect(result.error).toBeUndefined();
    expect(value.UPLOAD_PART_URL_TTL_SECONDS).toBe(3600);
    expect(value.DELIVERY_URL_TTL_SECONDS).toBe(3600);
    expect(value.WORKER_INPUT_URL_TTL_SECONDS).toBe(21600);
    expect(value.QUEUE_ENQUEUE_TIMEOUT_MS).toBe(5000);
    expect(value.REDIS_HOST).toBe('redis');
    expect(value.REDIS_PORT).toBe(6379);
  });
});
