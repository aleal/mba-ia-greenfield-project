---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 3
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-01T16:39:24-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T16:37:31-03:00"
issues:
  - id: IC-3
    status: open
    summary: "TD-02 complete-time size rejection has no transition/error code in TD-11"
  - id: AMB-8
    status: open
    summary: "Worker ffprobe/ffmpeg presigned input URL: internal or public endpoint?"
  - id: AMB-9
    status: open
    summary: "No read surface for owner to observe processing_status / error code"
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

- **IC-3** — TD-02 says that after completing, "the API runs `HeadObject` and rejects the upload if the size exceeds 10GB", and TD-13 repeats that the size is "re-checked with `HeadObject` at complete". But TD-11's closed state machine (revision IC-2) lists only one complete-time rejection: "(2) `draft → failed` — rejeição no complete por TD-13 (assinatura não bate)". It also says "Qualquer outra transição é inválida". The closed `processing_error_code` set (revision AMB-7) has no code for size: `INVALID_CONTENT` is defined only as "assinatura do container não bate". So the size rejection has no legal transition, no error code, no HTTP status and no cleanup rule. Presigned part PUTs do not cap part length, so the case can happen. A related gap: should the actual size be checked against the declared `sizeBytes`, and which of the two does the `size_bytes` column store? Explicit choice: (a) extend TD-11 transition (2) to cover the size rejection and add a code (e.g. `FILE_TOO_LARGE`, or `SIZE_MISMATCH` if actual ≠ declared is also rejected), with the HTTP status, deleting the object and enqueueing no job, as with the signature rejection; (b) reuse `INVALID_CONTENT` by widening its definition in TD-11 to "the uploaded object fails a complete-time check (signature or size)"; (c) reject with no state change: the row stays `draft`, the multipart object is deleted, the client gets a 4xx and may start a new upload. Record the chosen option as a revision of TD-11 (and of TD-02 if the declared-vs-actual rule changes).

### Ambiguities

- **AMB-8** — TD-07 decides "`execFile` of ffprobe/ffmpeg with presigned-URL input", and the worker runs in its own Compose container (TD-06). TD-04 splits endpoints into "internal `S3_ENDPOINT` = Compose service name + `S3_PUBLIC_ENDPOINT` for client-facing presigned URLs". The IC-1 revision of TD-14 handles only the *test* side: a helper re-targets API-issued URLs while keeping the `Host` header. Nothing says which endpoint signs the URLs the **worker** hands to ffprobe/ffmpeg at runtime. If the worker reuses the API's presigner (public endpoint, e.g. `http://localhost:9000` in dev), ffmpeg inside the container cannot reach it. That is exactly the Docker-networking failure the project CLAUDE.md forbids, and ffmpeg cannot easily apply TD-14's Host-preserving trick. Explicit choice: (a) server-internal consumers (the worker's ffprobe/ffmpeg input) presign against `S3_ENDPOINT` through a second presigner/client configured with the internal endpoint, and only client-facing URLs use `S3_PUBLIC_ENDPOINT`; (b) the worker skips presigning and streams the object through the SDK into ffmpeg's stdin (`pipe:0`). That loses range-based seeking for the thumbnail and moov-at-end probing, which conflicts with TD-07's rationale. Record as a revision of TD-04 or TD-07.
- **AMB-9** — The AMB-7 revision of TD-11 adds `processing_error_code` because otherwise "o dono não sabe por que o vídeo falhou", and the TD-10 revision returns 409 `VIDEO_NOT_READY` while processing runs. But no TD defines how the owner (or the future frontend) **reads** a video's `processing_status`, `processing_error_code`, slug and extracted metadata. The decided API surface covers initiate, part URLs, complete, stream URL, download URL and reprocess (TD-02, TD-10, TD-12). It has no status or detail read, so after `complete` a client cannot tell "still processing" from "failed with `NO_VIDEO_STREAM`". The boundary with phase 04 (Gerenciamento de Vídeos e Canal, which naturally owns listing and detail) is also unclear. Explicit choice: (a) phase 03 ships a minimal owner-only `GET` detail endpoint by id or slug, returning `processing_status`, `processing_error_code`, slug, title and metadata (404 for another channel, matching TD-10's matrix), and phase 04 extends it; (b) the `complete` and `reprocess` responses plus the 409 body of the stream/download endpoints carry the status and error code, with no dedicated read endpoint until phase 04; (c) defer all status visibility to phase 04 and accept that phase 03 E2E tests assert status only through the DB. Record as a revision of TD-11 or TD-10.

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
- **IC-1** _(resolved_by phase-03-videos/TD-14)_ — In-container E2E can't reach presigned URLs signed for `S3_PUBLIC_ENDPOINT`. Neither suggested option: URLs stay signed for `S3_PUBLIC_ENDPOINT` (TD-04 unchanged); in integration/e2e tests a helper sends the presigned request to the internal `S3_ENDPOINT` (Compose service name) preserving the signed URL's original `Host` header, as a reverse proxy would — SigV4 covers `Host`, not the network address, so MinIO validates the signature. No `/etc/hosts`, no endpoint collapse. Recorded as a TD-14 revision (cites TD-04).
- **IC-2** _(resolved_by phase-03-videos/TD-11)_ — TD-11 state machine completed: `draft → processing` (complete + valid signature, job enqueued); `draft → failed` (TD-13 complete-time rejection, object deleted, no job); `processing → ready`; `processing → failed` (permanent ffprobe error per TD-13, or transient retries exhausted per TD-12); `failed → processing` only via TD-12 reprocess and only when `processing_error_code = PROCESSING_ERROR`; content failures → 409 `VIDEO_NOT_REPROCESSABLE`. Any other transition is invalid. Recorded as a TD-11 revision.
- **AMB-6** _(resolved_by phase-03-videos/TD-12)_ — Stale-draft row cleanup explicitly deferred out of phase 03. Only the bucket lifecycle rule (abort incomplete multipart after 2 days) ships here; abandoned `draft` rows and slugs remain; the row-cleanup job goes to the backlog as a separate task. Recorded as a TD-12 revision.
- **AMB-7** _(resolved_by phase-03-videos/TD-11)_ — Added `processing_error_code` (varchar, nullable, set only in `failed`) with closed set `INVALID_CONTENT`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM` (permanent) and `PROCESSING_ERROR` (transient retries exhausted — the only reprocessable one). Technical details go to the worker log only, never to the API. Recorded as a TD-11 revision.
