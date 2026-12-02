# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG` (AOF on: `redis-cli config get appendonly` → `yes`)
- **MinIO:** `docker compose ps minio` shows `(healthy)` (healthcheck `mc ready local`)
- **storage-init:** `docker compose ps -a storage-init` shows `Exited (0)` — the bucket `$S3_BUCKET` exists. Re-running `docker compose up storage-init` is idempotent (an existing bucket counts as success).

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `redis` — Redis 7.4 (BullMQ queue), AOF persistence + `noeviction`, not published to the host
- `minio` — local S3 stand-in, port `9000`, credentials `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`; stale multipart uploads expire after 48h (`MINIO_API_STALE_UPLOADS_EXPIRY`)
- `storage-init` — one-shot (`amazon/aws-cli` pinned 2.x tag) that creates the `S3_BUCKET` bucket; `nestjs-api` waits for it to complete successfully
- `video-worker` — video processing worker (see "Video worker" below); no HTTP port

### Video worker

The worker is a separate process from the same codebase: entrypoint `src/worker/main.ts` (`NestFactory.createApplicationContext(WorkerModule)`, no HTTP server). The `video-processing` consumer is registered **only** in `WorkerModule` — the API (`AppModule`) never consumes jobs.

- **Start:** `docker compose up -d video-worker` (the service runs `npm run start:worker`, which builds into `dist-worker/` in watch mode so it never races the API's `dist/`). Compiled build: `npm run start:worker:prod` (`node dist/worker/main`).
- **Logs:** `docker compose logs -f video-worker`.
- **Scratch:** `WORKER_SCRATCH_DIR` (`/var/lib/streamtube/scratch`) is the named volume `worker-scratch`, mounted **only** in `video-worker` (never in `nestjs-api`). Its content is wiped on every worker boot; each job uses `{videoId}-{attempt}/` and removes it at the end.
- **ffmpeg/ffprobe:** come from `Dockerfile.dev` (Debian package); check with `docker compose exec video-worker ffprobe -version`. Both are called through `execFile` (no shell) on a presigned **internal** URL of the original (`WORKER_INPUT_URL_TTL_SECONDS`), so the original is never downloaded whole:
  - `src/worker/media/ffprobe.ts` + `probe-analysis.ts` — accepted `format_name`: `mov,mp4,m4a,3gp,3g2,mj2` and `matroska,webm` (otherwise `UNSUPPORTED_FORMAT`); needs a real video stream (cover art `attached_pic` is skipped) with positive duration (otherwise `NO_VIDEO_STREAM`).
  - `src/worker/media/ffmpeg-args.ts` + `ffmpeg.ts` — `playback.mp4`: remux (`-c copy`) when the video is H.264 and the audio is AAC or absent, otherwise transcode `libx264 -preset veryfast -crf 23` + AAC 128k; always `+faststart`. `thumbnail.jpg`: one frame at 10% of the duration (first frame below 1 s), width capped at 1280 without upscale.
- **Processor:** `src/worker/video.processor.ts` (`VideoProcessor`, `@Processor('video-processing')`). Every final write is conditioned on the job's `attempt` = the video's `processing_attempt`, so stale jobs are skipped. Permanent rejections end with `UnrecoverableError` (no retry) and delete the original; transient failures are rethrown for the BullMQ retry and mark `PROCESSING_ERROR` on the last attempt.
- **Redis connection:** the worker imports `QueueConsumerModule` (`src/queue/queue-consumer.module.ts`), never the API's `QueueModule`. Its connection follows BullMQ's recommendation for workers (`maxRetriesPerRequest: null`, offline queue enabled — `consumerRedisConnection` in `src/queue/redis-connection.ts`), so the consumer waits out a Redis restart. The API producer keeps `enableOfflineQueue: false` (fail fast → 503).
- **Production Dockerfiles** (API and worker images) are deferred to a separate backlog task — only `Dockerfile.dev` exists in this phase.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

### MinIO image

There is no downloadable official MinIO server image anymore. `minio` uses the Chainguard community rebuild **pinned by digest** (`cgr.dev/chainguard/minio@sha256:...`) — the Chainguard free tier only publishes `latest`, so never reference `latest` in `compose.yaml`. The comment above the service records the MinIO release inside the digest and the verification date. To re-pin: `docker pull cgr.dev/chainguard/minio:latest`, take the new `RepoDigests` entry, replace the digest, update the comment, then repeat the smoke: `minio` healthy, `storage-init` exits 0, `docker compose exec minio minio --version`.

### Object storage in production

The bucket and the lifecycle rule `AbortIncompleteMultipartUpload` (2 days) are **infrastructure responsibilities** in production. The application never calls `CreateBucket` nor `PutBucketLifecycleConfiguration`; locally, `storage-init` creates the bucket and `MINIO_API_STALE_UPLOADS_EXPIRY` plays the role of the lifecycle rule.

## Videos

### Module and main files

- `src/videos/videos.module.ts` (`VideosModule`) — imports `VideoStateModule`, `ChannelsModule`, `StorageModule`, `QueueModule`.
- `src/videos/videos.controller.ts` — HTTP routes; `videos.service.ts` — upload/complete/reprocess/delivery use cases.
- `src/videos/video-state.module.ts` + `video-state.service.ts` — owner of the `Video` repository and of every conditional status transition; shared by the API and the worker.
- `src/videos/entities/video.entity.ts` — `Video`, `VideoProcessingStatus`, `VideoProcessingErrorCode`.
- `src/videos/videos.constants.ts` — limits (64 MiB parts, 10 GiB max, allowed extensions/content types) and storage keys (`originalKeyFor`, `playbackKeyFor`, `thumbnailKeyFor`).
- `src/videos/video-slug.util.ts`, `container-signature.util.ts`, `exceptions/video.exceptions.ts`, `videos.throttle.ts` (120 req/min).

### Endpoints

All routes require the access token (global `JwtAuthGuard`; none is `@Public`) and act only on the caller's videos — another channel's video answers `404 VIDEO_NOT_FOUND`. The contract is in `openapi.json` (`npm run openapi:export`).

| Method | Path | Success | Purpose |
|---|---|---|---|
| `POST` | `/videos` | 201 | Create a `draft` and open the multipart upload session |
| `GET` | `/videos/:slug` | 200 | Status and, when `ready`, metadata |
| `GET` | `/videos/:slug/upload/parts` | 200 | Parts already stored (resume) |
| `POST` | `/videos/:slug/upload/part-urls` | 200 | Presigned part URLs (public endpoint; up to 100 per request) |
| `POST` | `/videos/:slug/upload/complete` | 202 | Assemble the parts, check size and container signature, enqueue processing |
| `POST` | `/videos/:slug/reprocess` | 202 | Re-enqueue a video `failed` with `PROCESSING_ERROR` |
| `GET` | `/videos/:slug/playback` | 200 | Presigned streaming URL of `playback.mp4` (`ready` only, else `409 VIDEO_NOT_READY`) |
| `GET` | `/videos/:slug/download` | 200 | Presigned download URL (`attachment; filename="{slug}.mp4"`), `ready` only |

### Status lifecycle (`processing_status`)

- `draft` → created by `POST /videos`; upload in progress. Stays `draft` on `410 UPLOAD_EXPIRED` and `400 INVALID_UPLOAD_PARTS`.
- `draft` → `processing` on `complete` (job enqueued) — or → `failed` with `INVALID_SIZE` / `INVALID_CONTENT` (422), or with `PROCESSING_ERROR` when the queue is unavailable (503 `QUEUE_UNAVAILABLE`).
- `processing` → `ready` (worker wrote playback + thumbnail and the metadata) or → `failed` with `UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM` (permanent) or `PROCESSING_ERROR` (retries exhausted).
- `failed` + `PROCESSING_ERROR` → `processing` on `reprocess` (`processing_attempt` + 1, new job). The other error codes are permanent.

## Object storage

- **Image:** MinIO Chainguard pinned by digest (see "MinIO image" above); the `storage-init` one-shot creates the bucket.
- **Buckets:** `S3_BUCKET` (`streamtube-videos`) for the app; tests use `${S3_BUCKET}-test` (`src/test/storage.ts`).
- **Keys:** `videos/{videoId}/original`, `videos/{videoId}/playback.mp4`, `videos/{videoId}/thumbnail.jpg`.
- **Endpoints:** two S3 clients in `src/storage/` (`STORAGE_S3_CLIENT.INTERNAL` / `.PUBLIC`). `S3_ENDPOINT` (`http://minio:9000`, Compose service name) is used for every call from the API and the worker; `S3_PUBLIC_ENDPOINT` (`http://localhost:9000`, reachable from outside Compose) is used **only** to presign URLs handed to clients, because the signature covers the host. URL TTLs: `UPLOAD_PART_URL_TTL_SECONDS`, `DELIVERY_URL_TTL_SECONDS`.
- `StorageService` (multipart, object operations, output uploads via `lib-storage`) and `StoragePresignerService` (presigned URLs).

## Queue

- **BullMQ on Redis** (`REDIS_HOST=redis`, `REDIS_PORT`), config namespace `queue` (`src/config/queue.config.ts`).
- **Queue** `video-processing`, **job** `process`, payload `{ videoId, attempt }`, job id `{videoId}-{attempt}` (`src/queue/video-processing.constants.ts`).
- **Retries:** `attempts: 3`, exponential backoff starting at 30 s; failed jobs are retained. The processor uses `lockDuration` 30 s and `maxStalledCount` 1.
- **Producer:** `VideoProcessingProducer` in `QueueModule` (API only), connection with `enableOfflineQueue: false`; an enqueue that does not finish within `QUEUE_ENQUEUE_TIMEOUT_MS` fails with `EnqueueFailedError` → 503 `QUEUE_UNAVAILABLE`.
- **Consumer:** `QueueConsumerModule` (worker only), consumer connection — see "Video worker".

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build

npm test                                 # Unit + integration tests (script runs jest --runInBand)
npm run test:integration                 # Integration tests only (--runInBand)
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (script runs jest --runInBand)
npm run openapi:export                   # Build and regenerate openapi.json

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database, test bucket (`${S3_BUCKET}-test`) and Redis. They **must** run serially — the `test` and `test:e2e` scripts already pass `--runInBand`, so no extra flag is needed:

```bash
docker compose exec nestjs-api npm test           # unit + integration
docker compose exec nestjs-api npm run test:e2e   # e2e
```

The tests run against the real Compose infrastructure (`db`, `redis`, `minio`, and the `ffmpeg`/`ffprobe` binaries of the image) — `nestjs-api` must be up with its dependencies. Test queues use a per-run BullMQ prefix (`src/test/queue.ts`), never the application's `bull:` keys. Infrastructure failures are simulated by the infrastructure, never by mocking application code: the S3 client or queue connection is overridden by one pointing at an unreachable address (`unreachable-host:9`), and a Redis restart is simulated with the stoppable TCP proxy in `src/test/redis-outage-proxy.ts`.

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
