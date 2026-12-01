---
libs:
  "@nestjs/bullmq":
    version: "^12.0.2"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-12-01T16:34:14-03:00"
  "bullmq":
    version: "^6.7.10"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-01T16:34:14-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1183.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-01T16:34:14-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1183.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-01T16:34:14-03:00"
  "@aws-sdk/lib-storage":
    version: "^3.1183.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-01T16:54:24-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T20:14:26-03:00"
---

# Library References

Not installed yet. The versions are the npm `latest` on 2026-12-01. `@nestjs/bullmq@12` declares peers `@nestjs/common|core ^10 || ^11 || ^12` and `bullmq ^3–^6`, so it is compatible with the project's NestJS 11.

### @nestjs/bullmq

Used by: TD-01, TD-06, TD-12.

- Root connection: `BullModule.forRootAsync({ inject: [ConfigService], useFactory: (config) => ({ connection: { url: config.get('REDIS_URL') } }) })`. The host is the Compose service name (`redis`), never `localhost`.
- Queue registration: `BullModule.registerQueue({ name: 'video-processing' })` in the module that produces or consumes the queue.
- Producer (API): `constructor(@InjectQueue('video-processing') private readonly queue: Queue) {}`, then ``await this.queue.add('process', { videoId, attempt }, { jobId: `${videoId}-${attempt}`, attempts: 3, backoff: { type: 'exponential', delay: 30_000 } })``. `attempt` is the video's `processing_attempt`, incremented in the same conditional update that moves it to `processing` (TD-12 revision AMB-14). The separator is `-` because BullMQ rejects `:` in custom job ids.
- Consumer (worker entrypoint only, TD-06):
  ```ts
  import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
  import type { Job } from 'bullmq';

  @Processor('video-processing')
  export class VideoProcessor extends WorkerHost {
    async process(job: Job<{ videoId: string; attempt: number }>) { /* ... */ }
    @OnWorkerEvent('failed') onFailed(job: Job, err: Error) { /* ... */ }
  }
  ```
  Register the `@Processor` provider **only** in the worker's module. Otherwise the API process also consumes jobs and runs FFmpeg (AMB-5 item 4).

### bullmq

Used by: TD-01, TD-12, TD-14.

- Retries: `attempts: 3` + `backoff: { type: 'exponential', delay: 30000 }`. The delay is `2^(attempt-1) * delay` (30s, 60s). Without `attempts` there is no retry. Without `backoff` the retry runs immediately.
- Permanent errors: `throw new UnrecoverableError('unsupported_format')` (`import { UnrecoverableError } from 'bullmq'`) moves the job to failed **without retries**, whatever `attempts` is set to. Use it for content rejections (TD-13) and invalid files (TD-12).
- Dedup: a custom `jobId` makes a re-`add` with the same id a no-op **while that job is still in the queue**. Here the id is `{videoId}-{n}`, one per processing attempt (TD-12 revisions AMB-12/AMB-14), so a reprocess always gets a fresh id and is never swallowed by the old failed job that `removeOnFail` keeps. Stalled jobs return to wait and are reprocessed, so the job must be idempotent.
- Tests (TD-14): use a unique `prefix` per test run and `queue.obliterate({ force: true })` in `beforeEach`.
- Redis must run with `maxmemory-policy noeviction`.

### @aws-sdk/client-s3

Used by: TD-02, TD-04, TD-12, TD-13, TD-15.

- Client for MinIO/S3: `new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })`. In SDK v3 the option is named `forcePathStyle`. TD-04 calls for **two** clients: one on `S3_ENDPOINT` (internal, for the API's and worker's own calls) and one on `S3_PUBLIC_ENDPOINT` (used only for presigning URLs handed to the client). The signature includes the host, so a URL signed with the internal host does not work from outside the Compose network.
- Multipart: `CreateMultipartUploadCommand` → `UploadId`. The client uploads each part with a presigned `UploadPartCommand({ Bucket, Key, UploadId, PartNumber })`. Use `ListPartsCommand` to resume. Finish with `CompleteMultipartUploadCommand({ MultipartUpload: { Parts: [{ PartNumber, ETag }] } })` or cancel with `AbortMultipartUploadCommand`. The client must read the `ETag` from each part's response. A browser can only do that if the bucket CORS config **exposes the `ETag` header**. That CORS config is deferred to the frontend phase together with the browser uploader (TD-02 revision, AMB-1). In this phase the bucket has **no CORS configuration**, because only non-browser clients (e2e tests) upload parts.
- At complete: `HeadObjectCommand` (`ContentLength` ≤ 10 GiB), then `GetObjectCommand({ Range: 'bytes=0-4095' })` for the signature check (TD-13), and `DeleteObjectCommand` on rejection.
- Lifecycle (TD-12): the application makes **no** `PutBucketLifecycleConfigurationCommand` call. In production the 2-day `AbortIncompleteMultipartUpload` rule on the S3 bucket is set up by the infrastructure. Locally, MinIO does not support that lifecycle action, so the MinIO service in `compose.yaml` sets `MINIO_API_STALE_UPLOADS_EXPIRY=48h` (server-wide, swept every ~6h by default).
- Bucket creation (TD-05 revision): the application **never** creates buckets (no `CreateBucketCommand` in app code). Locally, the one-shot `storage-init` Compose service (`amazon/aws-cli`, `aws s3api create-bucket`, with `BucketAlreadyOwnedByYou` counted as success) creates `S3_BUCKET` before `nestjs-api` and the worker start. In production the infrastructure provisions the bucket. Tests create their own test bucket (TD-14).

### @aws-sdk/s3-request-presigner

Used by: TD-02, TD-04, TD-10.

- `getSignedUrl(client, command, { expiresIn })`. The default `expiresIn` is 900 s. Delivery URLs (streaming and download, TD-10) pass `expiresIn` from `DELIVERY_URL_TTL_SECONDS` (default `3600`). It works with any command (`UploadPartCommand`, `GetObjectCommand`).
- Download (TD-10): `new GetObjectCommand({ Bucket, Key: 'videos/{uuid}/playback.mp4', ResponseContentDisposition: 'attachment; filename="<slug>.mp4"' })`. `response-*` overrides only work on signed requests, which presigned URLs are.
- Streaming: a GET with `Range: bytes=…` on the presigned URL returns `206 Partial Content`. This is the AMB-1/AMB-2 acceptance test.

### @aws-sdk/lib-storage

Used by: TD-15 (worker output upload: `playback.mp4` and `thumbnail.jpg`).

Context7 served the current docs for `/aws/aws-sdk-js-v3` (no index for 3.1183.0). `lib-storage` ships from the same monorepo as `client-s3`, so pin it to the **same version** as `@aws-sdk/client-s3`.

- Upload from the scratch file through the worker's **internal** client (the one on `S3_ENDPOINT`, TD-04):
  ```ts
  import { Upload } from '@aws-sdk/lib-storage';

  const upload = new Upload({
    client: internalS3,
    params: {
      Bucket,
      Key: `videos/${videoUuid}/playback.mp4`,
      Body: fs.createReadStream(path),
      ContentType: 'video/mp4', // 'image/jpeg' for the thumbnail
      ContentLength: (await fs.promises.stat(path)).size,
    },
    partSize: 64 * 1024 * 1024, // same as TD-02; min 5 MiB
    queueSize: 4,               // default 4 → ~256 MiB buffered per job
    leavePartsOnError: false,   // default: calls AbortMultipartUpload on failure
  });
  await upload.done();
  ```
- Size handling: `totalBytes = ContentLength ?? byteLength(Body)`. A `ReadStream` has no known length, so pass `ContentLength` from `stat` to get a known part count and accurate progress. With no `partSize`, the library uses `max(5 MiB, ceil(total / 10_000))`, which keeps S3's 10,000-part cap. A body smaller than one part goes up as a single `PutObject` (the thumbnail), and anything larger goes up as a multipart upload (`playback.mp4`, 10 GiB / 64 MiB = 160 parts).
- Progress: `upload.on('httpUploadProgress', ({ loaded, total }) => …)`. On Node it fires once per finished part.
- Cancel: `await upload.abort()` (or pass `abortController` in the options) makes the pending `done()` reject with an `Error` whose `name === 'AbortError'`. Parts already in flight finish on their own. A process killed mid-upload never reaches the abort, which leaves an incomplete multipart upload behind. The production lifecycle rule (abort after 2 days, set up by the infrastructure, TD-12) cleans it up on S3. Locally, `MINIO_API_STALE_UPLOADS_EXPIRY=48h` does the same on MinIO.
- Keys are deterministic (TD-03), so a retry overwrites the previous attempt's object. Parts are not reused across attempts.
