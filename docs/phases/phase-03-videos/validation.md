---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 4
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-01T16:34:30-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T16:32:16-03:00"
issues:
  - id: IC-1
    status: open
    summary: "In-container E2E can't reach presigned URLs signed for S3_PUBLIC_ENDPOINT"
  - id: IC-2
    status: open
    summary: "TD-11 state machine omits draft→failed (TD-13) and failed→processing (TD-12)"
  - id: AMB-6
    status: open
    summary: "TD-12 stale-draft cleanup (7 days): in phase scope or not, and by what mechanism"
  - id: AMB-7
    status: open
    summary: "Failure reason not persisted: no column/code catalog for TD-13/TD-12 failures"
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

- **IC-1** — TD-04 issues client-facing presigned URLs against `S3_PUBLIC_ENDPOINT` (host-reachable, e.g. `http://localhost:9000`), while TD-14 says "ffmpeg installed in `Dockerfile.dev` so tests run in the container" and the TD-02 revision (AMB-5) requires "um teste e2e prova isso enviando as partes direto ao MinIO", and the TD-10 revision (AMB-2) requires "requisição com header `Range` na URL pré-assinada retorna `206 Partial Content`". Those E2E tests run *inside* the Compose network, where the public host doesn't resolve to MinIO, and SigV4 signs the `Host` header, so the test can't just rewrite the URL to `minio:9000`. As written, the two E2E proofs that close AMB-2 and AMB-5 can't pass. Explicit choice: (a) in the test env, set `S3_PUBLIC_ENDPOINT` equal to the internal endpoint (`http://minio:9000`). Simple, but the test no longer exercises the internal/public split. (b) Make one hostname resolve to MinIO both on the host and inside the network (for example `S3_PUBLIC_ENDPOINT=http://minio:9000` plus a host `/etc/hosts` entry, or a Compose network alias). (c) Have the test sign with a dedicated presigner bound to the internal endpoint and accept that the public-endpoint wiring is covered only by a unit test. Record the choice as a TD-04 or TD-14 revision.
- **IC-2** — The TD-11 revision fixes the lifecycle as "`draft` → `processing` → `ready` | `failed`". That list leaves out two transitions that other decided TDs require: (1) TD-13 rejects content at **complete** ("→ 422, object deleted, no job enqueued") and sets `processing_status = failed` while the row is still `draft`, so `draft → failed` is needed. (2) TD-12's "owner-triggered reprocess endpoint" needs `failed → processing`, which TD-13 forbids for content rejections ("no retry and no reprocess"). The reprocess guard therefore has to tell transient failures from permanent ones (see AMB-7). Explicit choice: append a TD-11 revision listing the full set of allowed transitions, including `draft → failed` (complete-time rejection) and `failed → processing` (reprocess, permanent failures excluded), plus the domain error the reprocess endpoint returns when it refuses.

### Ambiguities

- **AMB-6** — TD-12's Recommendation proposes "a stale-draft cleanup after 7 days", but the decided option text only lists "bucket lifecycle aborts incomplete multipart uploads after 2 days". After the 2-day abort, a video stuck in `draft` has no storage parts left yet keeps its row and slug forever, unless a cleanup exists. An implementer would have to ask: is row cleanup in scope for phase 03? If it is, what runs it (a BullMQ repeatable job in the worker, a cron in the API, or something else), what does it do (delete the row or mark it `failed`), and what threshold applies (7 days)? Explicit choice: append a TD-12 revision that either brings the cleanup into scope with its mechanism and threshold, or defers it explicitly. If it is deferred, name the phase that owns it.
- **AMB-7** — TD-13 requires `processing_status = failed` "with a user-safe error code", and TD-12 separates permanent failures from transient ones that exhausted their retries. However, the closed column list in the TD-11 revision (AMB-4) has no failure-reason column, and no TD lists the error codes. Without them, the entity can't be specified, the reprocess guard from IC-2 can't decide eligibility, and the owner can't tell why a video failed. Explicit choice: append a TD-11 (or TD-13) revision that adds the column (for example a nullable `failure_code`) and the closed code catalog (for example `INVALID_CONTAINER`, `NO_VIDEO_STREAM`, `CORRUPT_FILE`, `SIZE_MISMATCH`, `PROCESSING_ERROR`), marking each code as permanent or retryable.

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
