---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-02T15:10:33-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-02T14:59:26-03:00"
  docs/decisions/technical-decisions-minio-local-image-chainguard.md: "2026-12-02T14:59:26-03:00"
issues:
  - id: OQ-16
    status: resolved
    summary: "minio-local-image-chainguard/TD-01 pending — overlaps decided TD-05 (MinIO image)"
    resolved_by: minio-local-image-chainguard/TD-01
  - id: IC-10
    status: resolved
    summary: "Cover-art-only file passes TD-13 \"≥1 video stream\" but IC-9 finds no non-cover stream"
    resolved_by: phase-03-videos/TD-13, phase-03-videos/TD-11
  - id: IC-8
    status: resolved
    summary: "P-3 keeps draft on storage error after uploadId consumed → IC-6 409 dead-end"
    resolved_by: phase-03-videos/TD-02
  - id: IC-9
    status: resolved
    summary: "P-5 picks non-cover video stream but -map 0:v:0 may select the cover art"
    resolved_by: phase-03-videos/TD-07, phase-03-videos/TD-09
  - id: IC-7
    status: resolved
    summary: "TD-13 extension allowlist: Recommendation has .m4v, PB-10 revision omits it"
    resolved_by: phase-03-videos/TD-13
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

_Iteration 24:_ context.md was regenerated after the final sync (Decisions Index summaries rewritten, neighbor/sequencing lines trimmed). The only new decision content is the 2026-12-02 TD-02 revision: `EntityTooSmall` on `CompleteMultipartUpload` → 400 `INVALID_UPLOAD_PARTS`, video stays `draft`, and the error is removed from the P-3 503 list. It agrees with the rest of the set. (1) S3 leaves the multipart open after `EntityTooSmall`, so the `upload_id` is still live. The client can call `GET …/upload/parts`, request fresh part URLs and re-send the bad parts, as with `InvalidPart*`. (2) It can't happen on the IC-8 resume path, because `parts[]` is ignored there and `CompleteMultipartUpload` already succeeded. (3) It doesn't conflict with the AMB-5 / TD-14 single-part test: S3 only rejects non-last parts under 5 MiB. (4) TD-11's state machine and code set don't change. No new IC/AMB/MD/DG/ICC/OQ. UI Inventory is absent (`ui_in_scope: false`), so UIG-N and the Decisão #29 contract-sync check don't apply. Only one phase-scope doc covers NN=3, so Check 8 is skipped. All notes from iterations 17–23 still apply. One small item for `/plan-build`: add an `EntityTooSmall` case to the complete SI's error-mapping test, next to `InvalidPart` / `InvalidPartOrder`.

_Iteration 23:_ I checked the OQ-16 resolution. `minio-local-image-chainguard/TD-01` is decided (A, `cgr.dev/chainguard/minio` pinned by digest, MinIO `RELEASE.2026-11-23T00-10-37Z`), and `phase-03-videos/TD-05` is now `superseded-by`. That TD is neither pending nor decided, so it raises no OQ. The storage capability stays covered by TD-03/TD-04/TD-14/TD-15 and the new TD-01. The `storage-init` bootstrap (`amazon/aws-cli` 2.x tag, `create-bucket` against `http://minio:9000`, `service_healthy` → `service_completed_successfully`, no app-side bucket creation) moved over unchanged, and it agrees with TD-04 PB-8 (`S3_BUCKET=streamtube-videos`), TD-12 (lifecycle owned by infra) and TD-14 (test bucket created by the tests). No new contradiction and no conflict with inherited TDs. Three notes for `/plan-build`, none of them an issue: (1) a few active revisions still point to the superseded TD-05 in their text. TD-04 PB-8 says "`storage-init` da revisão de TD-05", and TD-12's local-expiry revision and its PB-8 revision say "release de 2025-09 / revisão PB-8 de TD-05". The new TD-01's "Not carried over" paragraph already says how to read them: the `MINIO_API_STALE_UPLOADS_EXPIRY` check runs against the Chainguard digest, and `storage-init` comes from the new TD-01. The OQ-16 resolution chose not to add a TD-12 revision for this, so cite `minio-local-image-chainguard/TD-01` in those SIs, not TD-05. (2) `## Capability Coverage` still lists TD-05 under "Serviço de armazenamento". Ignore it when attaching TDs to SIs. (3) Chainguard images are minimal, often with no shell, `curl` or `mc`. `storage-init` depends on `minio` being `service_healthy`, so the SI that writes the MinIO `healthcheck` must use a command that exists in the pinned digest, and the Compose smoke should confirm it. Same goes for the `server /data` command and the `MINIO_API_STALE_UPLOADS_EXPIRY=48h` env on that digest.

_Iteration 22:_ context.md now pulls in the ad-hoc doc `minio-local-image-chainguard` (`related_phases: [3]`), whose only TD is pending (OQ-16). I also checked the three revisions added since iteration 21. (1) TD-01 PB-15 (`REDIS_HOST` default `redis`, `REDIS_PORT` default `6379`, Joi-validated, read by `queue.config.ts` via `registerAs('queue')`, no `REDIS_URL`) matches the phase-01 config conventions and the Compose service-name networking rule. (2) TD-13 PB-16 (case-insensitive extension match, `fileName` still not persisted) matches the PB-10/IC-7 allowlist. (3) TD-11 PB-17 (`bit_rate` = ffprobe `format.bit_rate` as an integer, `null` when absent or not numeric) matches the nullable `bitRate` in `ready` from P-8. None of them adds a contradiction. Earlier notes still apply, including the missing `max(604800)` on `DELIVERY_URL_TTL_SECONDS` (iteration 17, note 1).

_Iteration 21:_ checked the two TD-02 revisions that closed the iteration-20 notes. They supersede the iteration-20 suggestion to delete before the update. (1) Rejection order (conditional `draft → failed` → `DeleteObject` → 422) is coherent with IC-6/IC-8: a concurrent complete that re-reads after the update sees `failed` and gets 409, and P-3 (503, state unchanged) now only applies before the transition. (2) `parts[]` required and validated on the resume path matches the single PB-2 DTO. No new contradiction. Two notes for `/plan-build`, neither of them an issue: (a) TD-11 transition (2) and the TD-13 Recommendation still say the rejected object "is deleted". Read that through the TD-02 revision: deletion is best-effort after the update, and a failed `DeleteObject` leaves an orphan that no lifecycle rule collects, since `AbortIncompleteMultipartUpload` only covers incomplete multiparts. Log it with the video id and key so it can be cleaned up by hand. (b) Narrow race: complete B re-reads `draft` + object present and takes the IC-8 resume path while complete A rejects the same content and then deletes the object. B's size `HeadObject` or signature read can hit `NotFound`/`NoSuchKey` and answer 503 `STORAGE_UNAVAILABLE` instead of 409. A retry re-reads `failed` and gets 409, so it converges with no stuck state. Map `NotFound`/`NoSuchKey` on the resume path to a re-read of the video (not `draft` → 409) in the complete SI if you want the exact contract.

_Iteration 20:_ checked the IC-8 revision of TD-02 (resumable complete) and the IC-9 revisions of TD-07/TD-09 (index-based `-map`). IC-8 is coherent with TD-11's closed state machine, the TD-01 IC-4 enqueue compensation and P-3: two concurrent resumed completes still converge through the conditional update (the loser gets 409). In the rejection path, `DeleteObject` must run **before** the conditional `draft → failed`, otherwise P-3's "state unchanged" can't hold. Write it that way in the complete SI. Side effect, not an issue: if the delete succeeds and the DB update then fails, a retry finds `draft` with no object and gets 410 `UPLOAD_EXPIRED`. That's acceptable, since the content was invalid anyway. IC-9 removes the `0:v:0` cover-art mismatch but leaves the "no non-cover video stream" case undefined (IC-10). Small detail for the DTO SI: on the resume path the `parts[]` body is ignored, but it is still validated, so a retrying client must resend it.

_Iteration 19:_ the P-1 to P-8 revisions were checked against each other, TD-11's closed state machine and code set, and the inherited conventions. P-1 (`redis:7.4-alpine`, AOF, named volume), P-2 (`@Throttle` 120/60 s on `VideosController`, global 10/60 s guard from phase-02-auth/TD-08 unchanged), P-4 (EBML at offset 0 / `ftyp` or legacy QuickTime box type at offset 4), P-6 (literal `format_name`), P-7 (`ON DELETE NO ACTION`; `duration_seconds decimal(10,3)`) and P-8 (fields omitted outside their state, nullable `audioCodec`/`bitRate` in `ready`) introduce no contradiction. The two problems are P-3 (IC-8) and P-5 (IC-9). Two notes, neither of them an issue: (4) the label "P-7" is used twice, once for the TD-02 FK action and once for the TD-11 `duration_seconds` type. The audit trail stays unambiguous because the TD differs, but cite them as "TD-02 P-7" / "TD-11 P-7" in plan-build. (5) With the P-4 signature rule, the TD-14 fixture `image.jpg` (JPEG `FF D8 FF`) is now rejected at complete with `INVALID_CONTENT` and never reaches ffprobe. To keep the "probes as video" trap covered, test it at the worker/ffprobe layer (integration) and not in the full-pipeline E2E. The three notes below still apply.

_Iteration 18:_ the IC-7 revision of TD-13 (extension allowlist `.mp4 .mov .webm .mkv`, MIME set without `video/x-m4v`, ISO-BMFF still accepted by the signature check and ffprobe) matches PB-10 and the TD-13 Decision. It introduces no new contradiction.

_Non-blocking notes for `/plan-build` (iteration 17, not issues):_ the PB-1…PB-14 revisions (routes keyed by slug, camelCase `VideoResponse` shared by initiate/GET/complete/reprocess, `VIDEO_NOT_FOUND` on every video route, `declared_size_bytes` / `upload_id` columns, `ListParts MaxParts: 1` before signing, the `QUEUE_ENQUEUE_TIMEOUT_MS` + `enableOfflineQueue: false` producer, the `UNSUPPORTED_FORMAT` broadening, production Dockerfiles deferred, local bucket/scratch/image values) were checked against each other, against TD-11's closed state machine and code set, and against the inherited phase-01 Joi/`registerAs` and phase-02 TD-07 envelope conventions. No contradiction besides IC-7. Three implementation details: (1) the TTL keys are now capped unevenly. `UPLOAD_PART_URL_TTL_SECONDS` and `WORKER_INPUT_URL_TTL_SECONDS` have `max(604800)`, but `DELIVERY_URL_TTL_SECONDS` (TD-10) still has no cap, so give it the same SigV4 ceiling. (2) TD-13 PB-14 classifies "ffprobe non-zero after a successful `HeadObject`" as permanent. That means a MinIO blip in the few milliseconds between `HeadObject` and the probe's HTTP read would permanently fail a valid video, and only a user re-upload would fix it, since reprocess refuses `UNSUPPORTED_FORMAT`. The window is tiny and the rule is decided, so this is not an issue. If you want to close it within the decided rule, retry `HeadObject` after a failed probe and treat the failure as transient when it fails. (3) A ghost job (TD-01 PB-13) that passes the start guard before the compensation lands can still upload `playback.mp4` / thumbnail to the deterministic TD-03 keys after a later attempt has set `ready`. This is harmless: same input, same ffmpeg parameters, `lib-storage` `Upload` replaces the object atomically on `CompleteMultipartUpload` and aborts on error. Its final transition is discarded by the AMB-14 guard. Mention it in the worker SI so nobody "fixes" it with a lock.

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
- **IC-7** _(resolved_by phase-03-videos/TD-13)_ — TD-13 extension allowlist: Recommendation listed `.m4v`, PB-10 revision omitted it. Option (b), as a TD-13 Append revision: `.m4v` removal confirmed; extension allowlist is `.mp4`, `.mov`, `.webm`, `.mkv` and the MIME allowlist stays the TD-13 Decision set (`video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`), without `video/x-m4v`. ISO-BMFF stays accepted by the complete-time signature check and ffprobe. Rationale: allowlist tightened by policy.
- **IC-8** _(resolved_by phase-03-videos/TD-02)_ — P-3 kept the video in `draft` after a storage error once the `uploadId` was consumed, and the IC-6 rule then answered 409 to every retry (dead-end). Option (a): the complete is now resumable. On `NoSuchUpload`, if the video is still `draft` and the original object exists, the complete continues from where it stopped (size → signature → conditional update → `add`) instead of answering 409. Storage errors in those steps stay P-3 (503, state unchanged), and the client retries. The conditional update still arbitrates concurrent completes (the loser gets 409 `VIDEO_NOT_IN_UPLOAD`). Listing parts and part URLs keep the IC-6 rule, and the TD-11 state machine is unchanged. Recorded as an Append revision of TD-02.
- **IC-9** _(resolved_by phase-03-videos/TD-07, phase-03-videos/TD-09)_ — `-map 0:v:0` could select the cover art (`attached_pic`) while the metadata came from the real track. Option (b): the worker takes the absolute `index` of the chosen video stream (first with `attached_pic = 0`) and of the first audio stream from ffprobe, and ffmpeg maps `-map 0:{idxVideo}` plus, only if audio exists, `-map 0:{idxAudio}`. This applies to remux/transcode and to the thumbnail (video only). Recorded as Append revisions of TD-07 (P-5 rule) and TD-09 (`playback.mp4` output).
- **IC-10** _(resolved_by phase-03-videos/TD-13, phase-03-videos/TD-11)_ — A file whose only video streams are cover art (`attached_pic`) passed the TD-13 "≥1 video stream" check, but the IC-9 selection found no non-cover stream. Option (a), as Append revisions of TD-13 and TD-11: only streams with `disposition.attached_pic = 0` count as video streams. A file with none of them → `NO_VIDEO_STREAM` (permanent, no retry, not reprocessable). Acceptance and selection now use the same rule. The TD-14 `audio-only.m4a` fixture or a cover-art variant covers it.
- **Iteration 20 notes** _(resolved_by phase-03-videos/TD-02, clarification)_ — Both non-blocking notes are closed as TD-02 revisions. (1) Rejection order in the complete stays: conditional update `draft → failed` → `DeleteObject` → 422. This **overrides** the iteration-20 suggestion to delete before the update, so that a concurrent complete re-reading the video sees `failed` and gets 409 (IC-6). P-3 (503, state unchanged) covers storage failures before the transition. A `DeleteObject` failure after the update keeps the 422, and the object removal is best-effort and logged. (2) On the IC-8 resume path, `parts[]` stays required and validated even though it is ignored; the client resends the same list.
- **OQ-16** _(resolved_by minio-local-image-chainguard/TD-01)_ — `minio-local-image-chainguard/TD-01` decided **A**: Chainguard community rebuild `cgr.dev/chainguard/minio` pinned by digest `sha256:3d31f083…204070a` (MinIO `RELEASE.2026-11-23T00-10-37Z`), with the `storage-init` bucket bootstrap (`amazon/aws-cli` 2.x tag) carried over from TD-05. `phase-03-videos/TD-05` marked `<!-- status: superseded-by: minio-local-image-chainguard/TD-01 -->`; `related_phases: [3]` kept. The TD-05 PB-8 MinIO tag pin dies with TD-05, and the TD-12 PB-8 check of `MINIO_API_STALE_UPLOADS_EXPIRY` now runs on the Chainguard digest, as stated in TD-01's "Not carried over" paragraph (no separate TD-12 revision). context.md Decisions Index rows and `## Decisions Detail` regenerated.
