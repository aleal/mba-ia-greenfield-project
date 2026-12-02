import {
  AbortMultipartUploadCommand,
  CreateBucketCommand,
  DeleteObjectsCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import workerConfig from '../config/worker.config';
import { STORAGE_S3_CLIENT } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';

/**
 * Test-only bucket. Suites never touch the application bucket (`S3_BUCKET`),
 * which is created by the `storage-init` Compose service.
 */
export const TEST_BUCKET = `${process.env.S3_BUCKET ?? 'streamtube-videos'}-test`;

/** Address with nothing listening: simulates the storage being down. */
export const UNREACHABLE_S3_ENDPOINT = 'http://unreachable-host:9';

/**
 * Compiles `StorageModule` against the test bucket. Passing `internalClient`
 * replaces the internal S3 client (e.g. one on `UNREACHABLE_S3_ENDPOINT`) to
 * produce real network failures without mocking application code.
 */
export async function createStorageTestingModule(
  internalClient?: S3Client,
): Promise<TestingModule> {
  let builder = Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        load: [storageConfig, workerConfig],
      }),
      StorageModule,
    ],
  })
    .overrideProvider(storageConfig.KEY)
    .useValue({ ...storageConfig(), bucket: TEST_BUCKET });
  if (internalClient) {
    builder = builder
      .overrideProvider(STORAGE_S3_CLIENT.INTERNAL)
      .useValue(internalClient);
  }
  return builder.compile();
}

/** S3 client on the internal endpoint (`S3_ENDPOINT`), as the API uses it. */
export function createTestS3Client(
  endpoint = process.env.S3_ENDPOINT,
): S3Client {
  return new S3Client({
    endpoint,
    region: process.env.S3_REGION ?? 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID as string,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY as string,
    },
  });
}

/**
 * S3 client on the internal endpoint that sends one command (e.g.
 * `'DeleteObjectCommand'`) to `UNREACHABLE_S3_ENDPOINT` while every other
 * command reaches MinIO — a real network failure on just that operation,
 * without mocking application code.
 */
export function createTestS3ClientUnreachableFor(
  commandName: string,
): S3Client {
  const client = createTestS3Client();
  const unreachable = new URL(UNREACHABLE_S3_ENDPOINT);
  client.middlewareStack.add(
    (next, context) => (args) => {
      if (context.commandName === commandName) {
        const request = args.request as { hostname: string; port?: number };
        request.hostname = unreachable.hostname;
        request.port = Number(unreachable.port);
      }
      return next(args);
    },
    { step: 'build', name: 'unreachableForCommand', override: true },
  );
  return client;
}

/** Creates the test bucket; an existing bucket counts as success. */
export async function ensureTestBucket(client: S3Client): Promise<void> {
  try {
    await client.send(new CreateBucketCommand({ Bucket: TEST_BUCKET }));
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') {
      throw error;
    }
  }
}

/**
 * Removes every object and aborts every in-progress multipart upload under
 * `prefix` (the whole test bucket by default). Call it per suite / per test.
 */
export async function clearTestBucket(
  client: S3Client,
  prefix?: string,
): Promise<void> {
  let continuationToken: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: TEST_BUCKET,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );
    const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key as string }));
    if (keys.length > 0) {
      await client.send(
        new DeleteObjectsCommand({
          Bucket: TEST_BUCKET,
          Delete: { Objects: keys, Quiet: true },
        }),
      );
    }
    continuationToken = page.IsTruncated
      ? page.NextContinuationToken
      : undefined;
  } while (continuationToken);

  const uploads = await client.send(
    new ListMultipartUploadsCommand({ Bucket: TEST_BUCKET, Prefix: prefix }),
  );
  for (const upload of uploads.Uploads ?? []) {
    await client.send(
      new AbortMultipartUploadCommand({
        Bucket: TEST_BUCKET,
        Key: upload.Key,
        UploadId: upload.UploadId,
      }),
    );
  }
}

export interface PresignedResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export interface PresignedRequestOptions {
  method?: string;
  body?: Buffer | string;
  headers?: Record<string, string>;
}

/**
 * Sends a request to a presigned URL that was signed for `S3_PUBLIC_ENDPOINT`
 * (a host the test container cannot reach), delivering it to the internal
 * endpoint `S3_ENDPOINT` while preserving the original `Host` header. The
 * signature covers the host, so keeping it intact makes MinIO validate the
 * URL exactly as an external client would — no /etc/hosts nor network alias.
 */
export function sendPresignedRequest(
  presignedUrl: string,
  options: PresignedRequestOptions = {},
): Promise<PresignedResponse> {
  const signed = new URL(presignedUrl);
  const target = new URL(process.env.S3_ENDPOINT as string);
  const request = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const body = options.body;

  return new Promise((resolve, reject) => {
    const req = request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        method: options.method ?? 'GET',
        path: `${signed.pathname}${signed.search}`,
        headers: {
          ...options.headers,
          host: signed.host,
          ...(body !== undefined && {
            'content-length': String(Buffer.byteLength(body)),
          }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
