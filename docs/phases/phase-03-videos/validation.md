---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-01T17:52:57-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T17:48:11-03:00"
issues:
  - id: IC-6
    status: resolved
    summary: "Concurrent complete loser re-reads draft before winner commits → 410, not 409"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-15
    status: resolved
    summary: "Scratch dir identity when two jobs of the same video run at once (ghost/stall)"
    resolved_by: phase-03-videos/TD-15
  - id: IC-5
    status: resolved
    summary: "Concurrent/repeated complete hits NoSuchUpload → 410 instead of the promised 409"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-14
    status: resolved
    summary: "Worker behavior for a job whose video is not in processing (ghost job after timeout)"
    resolved_by: phase-03-videos/TD-12, phase-03-videos/TD-15
  - id: IC-4
    status: resolved
    summary: "Complete retry after 503 QUEUE_UNAVAILABLE hits consumed uploadId → 410 re-upload"
    resolved_by: phase-03-videos/TD-01
  - id: AMB-13
    status: resolved
    summary: "Enqueue failure after draft/failed→processing leaves video stuck in processing"
    resolved_by: phase-03-videos/TD-01
  - id: AMB-12
    status: resolved
    summary: "Reprocess endpoint: no access/eligibility/concurrency contract beyond content failures"
    resolved_by: phase-03-videos/TD-12
  - id: AMB-11
    status: resolved
    summary: "Upload-session endpoints: no error contract (non-draft, expired upload, bad parts)"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-10
    status: resolved
    summary: "TD-02 resume contract undefined: who tracks uploaded parts/ETags for complete"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-15
    status: resolved
    summary: "TD-15 pending — Worker Output Write Path (Scratch Disk and Upload of playback)"
    resolved_by: phase-03-videos/TD-15
  - id: MD-3
    status: resolved
    summary: "Worker write path for playback.mp4 (up to ~10 GiB > PutObject 5 GiB): no TD"
    resolved_by: phase-03-videos/TD-15
  - id: IC-3
    status: resolved
    summary: "TD-02 complete-time size rejection has no transition/error code in TD-11"
    resolved_by: phase-03-videos/TD-11
  - id: AMB-8
    status: resolved
    summary: "Worker ffprobe/ffmpeg presigned input URL: internal or public endpoint?"
    resolved_by: phase-03-videos/TD-04
  - id: AMB-9
    status: resolved
    summary: "No read surface for owner to observe processing_status / error code"
    resolved_by: phase-03-videos/TD-11
  - id: IC-1
    status: resolved
    summary: "In-container E2E can't reach presigned URLs signed for S3_PUBLIC_ENDPOINT"
    resolved_by: phase-03-videos/TD-14
  - id: IC-2
    status: resolved
    summary: "TD-11 state machine omits draft→failed (TD-13) and failed→processing (TD-12)"
    resolved_by: phase-03-videos/TD-11
  - id: AMB-6
    status: resolved
    summary: "TD-12 stale-draft cleanup (7 days): in phase scope or not, and by what mechanism"
    resolved_by: phase-03-videos/TD-12
  - id: AMB-7
    status: resolved
    summary: "Failure reason not persisted: no column/code catalog for TD-13/TD-12 failures"
    resolved_by: phase-03-videos/TD-11
  - id: AMB-1
    status: resolved
    summary: "Subproject boundary unclear: is next-frontend (uploader/player) in phase 03?"
    resolved_by: deferred_capability
  - id: AMB-2
    status: resolved
    summary: "Who may stream/download, and in which processing state (anon? owner-only?)"
    resolved_by: phase-03-videos/TD-10
  - id: AMB-3
    status: resolved
    summary: "Draft pre-registration: owner entity (user vs channel) and required fields"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-4
    status: resolved
    summary: "\"metadados\" undefined: which fields does processing extract and persist?"
    resolved_by: phase-03-videos/TD-11
  - id: AMB-5
    status: resolved
    summary: "\"sem impacto na performance\" has no measurable acceptance criterion"
    resolved_by: phase-03-videos/TD-02
  - id: MD-1
    status: resolved
    summary: "No TD on accepted input formats / upload content validation policy"
    resolved_by: phase-03-videos/TD-13
  - id: MD-2
    status: resolved
    summary: "No TD on test strategy for queue consumer, worker and FFmpeg pipeline"
    resolved_by: phase-03-videos/TD-14
  - id: OQ-1
    status: resolved
    summary: "TD-01 pending — Processing Queue Technology"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: "TD-02 pending — Upload Protocol for up to 10GB with Resume"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: "TD-03 pending — Bucket and Object Key Layout"
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: "TD-04 pending — Storage Endpoint Resolution for Presigned URLs"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: "TD-05 pending — Local MinIO Image Source"
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: "TD-06 pending — Video Worker Runtime Topology"
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: "TD-07 pending — FFmpeg Integration and Input Access"
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: "TD-08 pending — Unique Public Video Identifier (URL Slug)"
    resolved_by: phase-03-videos/TD-08
  - id: OQ-9
    status: resolved
    summary: "TD-09 pending — Playback Format for Streaming"
    resolved_by: phase-03-videos/TD-09
  - id: OQ-10
    status: resolved
    summary: "TD-10 pending — Delivery Mechanism for Streaming and Download"
    resolved_by: phase-03-videos/TD-10
  - id: OQ-11
    status: resolved
    summary: "TD-11 pending — Video Status Model"
    resolved_by: phase-03-videos/TD-11
  - id: OQ-12
    status: resolved
    summary: "TD-12 pending — Processing Failure and Abandoned-Upload Policy"
    resolved_by: phase-03-videos/TD-12
  - id: OQ-13
    status: resolved
    summary: "TD-13 pending — Upload Input Acceptance Policy and Content Validation"
    resolved_by: phase-03-videos/TD-13
  - id: OQ-14
    status: resolved
    summary: "TD-14 pending — Test Strategy for Queue Consumer, Video Worker and FFmpeg"
    resolved_by: phase-03-videos/TD-14
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._ _(`## UI Inventory` absent — check not applicable.)_

_Non-blocking note for `/plan-build` (iteration 14, not an issue):_ the IC-6 rationale says a concurrent complete whose winner was rejected (`INVALID_SIZE` / `INVALID_CONTENT`) is "covered by the re-read", which only holds if the winner applies the conditional `draft → failed` update **before** deleting the assembled object. If it deletes first, the loser can re-read `draft`, get no object from `HeadObject`, and answer 410 `UPLOAD_EXPIRED` instead of 409. That costs little: the client gets a misleading status for a file that would be rejected anyway. When drafting the complete-rejection SI, use this order: conditional update → delete object → 422. With the TD-03 revision, both the `HeadObject` and the delete use the `original_key` column.

_Non-blocking note for `/plan-build` (iteration 15, not an issue):_ the TD-03 revision makes `original_key` NOT NULL and fills it with `videos/{videoUuid}/original` when the draft row is created. So the video UUID must exist **before** the insert. Generate it in the application (e.g. `crypto.randomUUID()`) instead of relying on a DB default, and reuse it across the TD-08 slug-collision retry loop. Check the rest of the revision against the other TDs: TD-02 (IC-6 `HeadObject` probe), TD-07 (worker input), TD-10 (delivery) and TD-15 (deterministic output keys, overwritten on retry) now read keys from the columns. `playback_key` / `thumbnail_key` are written in the same conditional `processing → ready` update that TD-15/AMB-14 guards by `processing_attempt`. So a ghost job cannot set them. No contradiction found.

_Non-blocking notes for `/plan-build` (iteration 16, not issues):_ three revisions arrived after the plan was built: TD-02 (bucket CORS deferred), TD-05 (`storage-init` one-shot service) and TD-10 (`DELIVERY_URL_TTL_SECONDS`). All three are consistent with the other TDs and inherited conventions. `storage-init` matches TD-12 (prod bucket and lifecycle are infra-owned; the app never calls bucket-admin APIs) and TD-14 (tests still create their own test bucket from test setup, not app code). `DELIVERY_URL_TTL_SECONDS` follows the phase-01 Joi/`registerAs` convention. CORS deferral matches AMB-1 (UI deferred) and the TD-14/IC-1 helper (non-browser clients read `ETag` without CORS). Since `phase-03-videos.md` already exists, run `/plan-build 03` in append-mode to fold them in. Two implementation details: (1) the Joi rule for `DELIVERY_URL_TTL_SECONDS` should cap at `604800`, because SigV4 presigned URLs are limited to 7 days and `getSignedUrl` rejects larger `expiresIn`; (2) the `service_healthy` gate that `storage-init` waits on needs a MinIO healthcheck that works inside the pinned image (TD-05). Recent official MinIO images ship without `curl`, so use `mc ready local` and confirm it during the Compose smoke test TD-12 already asks for.

## Resolved Issues

- **MD-1** _(resolved_by phase-03-videos/TD-13)_ — No TD on accepted input formats / upload content validation policy. Closed by `/research` adding TD-13 (Upload Input Acceptance Policy and Content Validation, Cross-layer); its pending decision is tracked as OQ-13.
- **MD-2** _(resolved_by phase-03-videos/TD-14)_ — No TD on test strategy for queue consumer, worker and FFmpeg pipeline. Closed by `/research` adding TD-14 (Test Strategy for the Queue Consumer, Video Worker and FFmpeg pipeline, Backend); its pending decision is tracked as OQ-14.
- **AMB-1** _(resolved_by deferred_capability)_ — Subproject boundary: phase 03 is backend-only (`nestjs-project`), option (a). Upload, player and download UI recorded as `deferred` rows in context.md `## Non-UI / Deferred Capabilities`. "Streaming funcionando" is verified by an API/E2E test: a `Range` request on the presigned URL returns `206 Partial Content`.
- **AMB-2** _(resolved_by phase-03-videos/TD-10)_ — Access matrix: only the channel owner (authenticated) gets the stream/download URLs, and only when `processing_status = ready`. Another channel or missing → 404. Owner but not ready → 409 `VIDEO_NOT_READY`. Anonymous access deferred to phases 04/05. Recorded as a TD-10 revision.
- **AMB-3** _(resolved_by phase-03-videos/TD-02)_ — Owner = Channel (FK `channel_id`, resolved from the authenticated user, 1:1). Initiate payload: `title` (1–100), `fileName`, `contentType` (TD-13 allowlist), `sizeBytes` (1 B–10 GiB). Recorded as a TD-02 revision.
- **AMB-4** _(resolved_by phase-03-videos/TD-11)_ — Persisted metadata columns: `duration_seconds` (decimal), `width`, `height`, `video_codec`, `audio_codec` (nullable), `container_format`, `bit_rate` (nullable), `size_bytes`. No raw JSON blob. Recorded as a TD-11 revision.
- **AMB-5** _(resolved_by phase-03-videos/TD-02)_ — Measurable criterion: the API never receives video bytes (e2e uploads the parts straight to MinIO); the metadata-only endpoints cost the same regardless of file size; 10 GiB + 1 B → 400 at initiate, and the part size fits 10 GiB within 10,000 parts; all processing runs in the worker container. Recorded as a TD-02 revision.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 decided: A — BullMQ + Redis.
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 decided: A — S3 multipart presigned, direct-to-storage.
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 decided: A — single private bucket, `videos/{videoUuid}/…`.
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 decided: A — `S3_ENDPOINT` + `S3_PUBLIC_ENDPOINT`.
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 decided: A — last official MinIO image, pinned.
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 decided: A — same codebase, separate entrypoint + container.
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 decided: A — `execFile` ffprobe/ffmpeg over presigned URL.
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 decided: A — 11-char base64url slug, unique + retry.
- **OQ-9** _(resolved_by phase-03-videos/TD-09)_ — TD-09 decided: B — single normalized MP4 (H.264/AAC, faststart).
- **OQ-10** _(resolved_by phase-03-videos/TD-10)_ — TD-10 decided: A — presigned GET + `Content-Disposition: attachment`.
- **OQ-11** _(resolved_by phase-03-videos/TD-11)_ — TD-11 decided: B — orthogonal `processing_status`; enum revised to `draft → processing → ready | failed`.
- **OQ-12** _(resolved_by phase-03-videos/TD-12)_ — TD-12 decided: A — 3 attempts, exp. backoff 30s, permanent-error short-circuit, reprocess, 2-day multipart abort.
- **OQ-13** _(resolved_by phase-03-videos/TD-13)_ — TD-13 decided: B — allowlist + 4 KB signature check at complete + ffprobe authority.
- **OQ-14** _(resolved_by phase-03-videos/TD-14)_ — TD-14 decided: A — pyramid on real Compose infra + real ffmpeg + committed fixtures.
- **IC-1** _(resolved_by phase-03-videos/TD-14)_ — In-container E2E can't reach presigned URLs signed for `S3_PUBLIC_ENDPOINT`. Neither suggested option: URLs stay signed for `S3_PUBLIC_ENDPOINT` (TD-04 unchanged); in integration/e2e tests a helper sends the presigned request to the internal `S3_ENDPOINT` (Compose service name) preserving the signed URL's original `Host` header, as a reverse proxy would — SigV4 covers `Host`, not the network address, so MinIO validates the signature. No `/etc/hosts`, no endpoint collapse. Recorded as a TD-14 revision (cites TD-04).
- **IC-2** _(resolved_by phase-03-videos/TD-11)_ — TD-11 state machine completed: `draft → processing` (complete + valid signature, job enqueued); `draft → failed` (TD-13 complete-time rejection, object deleted, no job); `processing → ready`; `processing → failed` (permanent ffprobe error per TD-13, or transient retries exhausted per TD-12); `failed → processing` only via TD-12 reprocess and only when `processing_error_code = PROCESSING_ERROR`; content failures → 409 `VIDEO_NOT_REPROCESSABLE`. Any other transition is invalid. Recorded as a TD-11 revision.
- **AMB-6** _(resolved_by phase-03-videos/TD-12)_ — Stale-draft row cleanup explicitly deferred out of phase 03. Only the bucket lifecycle rule (abort incomplete multipart after 2 days) ships here; abandoned `draft` rows and slugs remain; the row-cleanup job goes to the backlog as a separate task. Recorded as a TD-12 revision.
- **AMB-7** _(resolved_by phase-03-videos/TD-11)_ — Added `processing_error_code` (varchar, nullable, set only in `failed`) with closed set `INVALID_CONTENT`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM` (permanent) and `PROCESSING_ERROR` (transient retries exhausted — the only reprocessable one). Technical details go to the worker log only, never to the API. Recorded as a TD-11 revision.
- **IC-3** _(resolved_by phase-03-videos/TD-11)_ — TD-02 complete-time size rejection had no transition/error code in TD-11. New code `INVALID_SIZE` added to the closed `processing_error_code` set: at complete, `HeadObject` of the assembled object; actual size > 10 GiB or ≠ declared `sizeBytes` → `draft → failed` with `INVALID_SIZE`, object deleted, no job enqueued, 422 with the matching domain code (same handling as `INVALID_CONTENT`). Not reprocessable. `size_bytes` stores the actual `HeadObject` size. Transition (2) `draft → failed` now covers `INVALID_CONTENT` and `INVALID_SIZE`. Recorded as revisions of TD-11 and TD-02.
- **AMB-8** _(resolved_by phase-03-videos/TD-04)_ — Option (a): two presigners. One configured with `S3_PUBLIC_ENDPOINT`, used only for client-facing URLs (upload parts, streaming, download); one configured with `S3_ENDPOINT` (Compose service name), used by the worker so ffprobe/ffmpeg read the video through an internal presigned URL (range seeking kept, no `pipe:0`). Recorded as revisions of TD-04 and TD-07.
- **AMB-9** _(resolved_by phase-03-videos/TD-11)_ — Option (a): minimal owner-only `GET` of the video by its unique identifier (TD-08 slug), returning `id`, `slug`, `title`, `processingStatus`, `processingErrorCode` (when `failed`), the extracted metadata (TD-11/AMB-4, when `ready`) and created/updated timestamps. Non-owner or missing → 404. No listing in this phase; phase 04 extends the resource. Recorded as a TD-11 revision.
- **MD-3** _(resolved_by phase-03-videos/TD-15)_ — Worker write path for `playback.mp4` (up to ~10 GiB, above the 5 GiB `PutObject` cap) had no TD. Closed by `/research` adding TD-15 (Worker Output Write Path — scratch disk and upload of `playback.mp4`, Backend); its pending decision is tracked as OQ-15.
- **OQ-15** _(resolved_by phase-03-videos/TD-15)_ — TD-15 decided: A — dedicated per-container scratch volume (`WORKER_SCRATCH_DIR`) + per-job dir `{videoId}/` wiped at attempt start, in `finally` and on boot; `playback.mp4` and thumbnail uploaded via `@aws-sdk/lib-storage` `Upload` (64 MiB parts, `queueSize` 4). Libraries: `@aws-sdk/lib-storage`, `@aws-sdk/client-s3`; `library-refs.md` updated with `@aws-sdk/lib-storage`.
- **AMB-10** _(resolved_by phase-03-videos/TD-02)_ — Option (b): owner-only list-parts endpoint, available only while the video is `draft`, backed by S3 `ListParts` on the stored `uploadId`, returning `partNumber`, `etag` and size per part — the client resumes even after closing the tab, re-uploading only missing parts with fresh presigned URLs. Complete takes the client-sent `parts[{ partNumber, etag }]` and the API calls `CompleteMultipartUpload` with that list. Recorded as a TD-02 revision.
- **AMB-11** _(resolved_by phase-03-videos/TD-02)_ — Option (a), TD-11 state machine untouched: non-`draft` video on part-URLs / list-parts / complete → 409 `VIDEO_NOT_IN_UPLOAD`; complete does `draft → processing` via conditional update, so a concurrent second complete gets the same 409. Upload expired/aborted by the 2-day lifecycle (S3 `NoSuchUpload`) → 410 `UPLOAD_EXPIRED`, video stays `draft` (row cleanup is the AMB-6 deferred task). S3-rejected `parts[]` (`InvalidPart` / `InvalidPartOrder`) → 400 `INVALID_UPLOAD_PARTS`, video stays `draft`, client may retry. All use the phase-02-auth/TD-07 error envelope. Recorded as a TD-02 revision.
- **AMB-12** _(resolved_by phase-03-videos/TD-12)_ — Option (a), as a TD-12 revision: reprocess is owner-only (other channel or missing → 404, TD-10 matrix). Any non-reprocessable state (`draft`, `processing`, `ready`, or `failed` with a content/size code) → 409 `VIDEO_NOT_REPROCESSABLE`. `failed → processing` is a conditional update (only while `failed` + `PROCESSING_ERROR`) that also clears `processing_error_code` and increments a persisted attempt counter, so a concurrent second call gets the same 409. Each reprocess enqueues a job with a fresh `jobId` `{videoId}-{n}` (`-` instead of `:`, which BullMQ forbids in custom ids), so the retained failed job does not dedup the new one. Success → 202 Accepted. Also closed the two non-blocking points as a TD-10 revision: presigned stream/download URLs valid for 1 h (env-configurable; expiry checked only at request start; client re-requests on 403), and download serves the normalized `playback.mp4` with `Content-Disposition: attachment; filename="{slug}.mp4"` (original not served this phase).
- **AMB-13** _(resolved_by phase-03-videos/TD-01)_ — Option (a) + AOF, recorded as revisions of TD-01 and TD-12: order is conditional update to `processing`, then BullMQ `add`. If the `add` fails, a conditional compensating update restores the previous state (`draft` on complete; `failed` + `PROCESSING_ERROR` on reprocess, attempt counter not reverted) and the API answers 503 `QUEUE_UNAVAILABLE` so the client retries. The Compose Redis service runs with AOF persistence (`appendonly yes`) so accepted jobs survive a restart. Also closed the three points left for plan-build: thumbnail frame at 10% of duration (first frame if < 1 s), JPEG max width 1280 px keeping aspect (TD-07 revision); transcode fallback `libx264 -preset veryfast -crf 23` + AAC 128 kbps + `+faststart` (TD-09 revision); complete-time container signature must match any allowed format, not necessarily the declared `contentType` (TD-13 revision).
- **IC-4** _(resolved_by phase-03-videos/TD-01)_ — Option (b), as a TD-01 revision adjusting AMB-13: on complete, if the BullMQ `add` fails after `CompleteMultipartUpload` and the conditional `draft → processing`, the compensating conditional update moves the video to `failed` with `processing_error_code = PROCESSING_ERROR` (TD-11 transition (4), already legal) instead of back to `draft`; the response stays 503 `QUEUE_UNAVAILABLE`. The assembled object stays in storage and the client recovers through the TD-12 reprocess endpoint (which has its own enqueue compensation), so no re-upload is needed; a repeated complete gets 409 `VIDEO_NOT_IN_UPLOAD` (TD-02/AMB-11). Reprocess-side compensation unchanged.
- **IC-5** _(resolved_by phase-03-videos/TD-02)_ — Option (a), as a TD-02 revision adjusting item (2) of the AMB-11 revision: when S3 answers `NoSuchUpload` on complete, list-parts or part URLs, the API re-reads the video. If it is no longer `draft`, the response is 409 `VIDEO_NOT_IN_UPLOAD`; only if it is still `draft` the response is 410 `UPLOAD_EXPIRED` and the video stays in `draft`. The fixed complete order (`CompleteMultipartUpload` → `HeadObject` → signature → conditional update → `add`) is unchanged.
- **AMB-14** _(resolved_by phase-03-videos/TD-12, phase-03-videos/TD-15)_ — Option (b), as revisions to TD-12 and TD-15: the video stores `processing_attempt`, incremented in the same conditional update that moves it to `processing` (complete, `n = 1`, and reprocess); the job carries `n` and its `jobId` is `{videoId}-{n}` on both paths (TD-12 AMB-12 separator `-`, since BullMQ forbids `:` in custom job IDs). At job start the worker re-reads the video and completes the job as a no-op success, without writing, if the video is not in `processing` or `processing_attempt ≠ n`. Final transitions `→ ready` / `→ failed` are conditional on `processing` + same `processing_attempt`; 0 rows affected → result discarded and only logged. Also recorded as a TD-12 revision (user request, not a validation issue): MinIO does not support the `AbortIncompleteMultipartUpload` lifecycle action (MinIO docs, S3 API compatibility); locally MinIO uses `MINIO_API_STALE_UPLOADS_EXPIRY=48h` (cleanup interval default 6h), and the 2-day lifecycle rule stays for S3 in production.
- **IC-6** _(resolved_by phase-03-videos/TD-02)_ — Option (a), as a TD-02 revision adjusting the IC-5 rule, no lock: on `NoSuchUpload` (complete, list-parts or part URLs) the API re-reads the video; not `draft` → 409 `VIDEO_NOT_IN_UPLOAD`. Still `draft` → `HeadObject` on the TD-03 original key: object present (a concurrent complete already assembled the upload but has not yet applied its conditional update) → 409 `VIDEO_NOT_IN_UPLOAD`; absent → 410 `UPLOAD_EXPIRED`, video stays `draft`. Complete order unchanged.
- **AMB-15** _(resolved_by phase-03-videos/TD-15)_ — Option (a), as a TD-15 revision replacing the `{videoId}/` of the Decision: each job's scratch dir is named by the job ID, `{videoId}-{n}/` under `WORKER_SCRATCH_DIR`, created at job start (after the AMB-14 start guard) and removed in `finally`; boot still wipes the whole scratch volume. Stalled jobs: ffmpeg/ffprobe run via async `execFile`, so the event loop is not blocked and BullMQ auto-renews the job lock (`lockRenewTime` = half of `lockDuration`) during long transcodes; worker uses the default `lockDuration` (30 s) with `maxStalledCount: 1` (BullMQ default, set explicitly), so only a worker that actually died gets its job re-delivered; the AMB-14 attempt check plus the per-job dir prevent cross-writes. The `stalled` event is logged. Also recorded as a TD-12 revision (user request, closing the point validation left for plan-build): the 2-day `AbortIncompleteMultipartUpload` lifecycle rule on the production S3 bucket is an infrastructure responsibility (configured outside the app, documented in CLAUDE.md/README); the app applies no lifecycle rules at boot. Locally, `MINIO_API_STALE_UPLOADS_EXPIRY=48h` stays.
