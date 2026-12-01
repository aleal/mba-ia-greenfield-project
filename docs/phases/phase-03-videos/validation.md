---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 19
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-01T16:22:49-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T16:18:47-03:00"
issues:
  - id: AMB-1
    status: open
    summary: "Subproject boundary unclear: is next-frontend (uploader/player) in phase 03?"
  - id: AMB-2
    status: open
    summary: "Who may stream/download, and in which processing state (anon? owner-only?)"
  - id: AMB-3
    status: open
    summary: "Draft pre-registration: owner entity (user vs channel) and required fields"
  - id: AMB-4
    status: open
    summary: "\"metadados\" undefined: which fields does processing extract and persist?"
  - id: AMB-5
    status: open
    summary: "\"sem impacto na performance\" has no measurable acceptance criterion"
  - id: MD-1
    status: open
    summary: "No TD on accepted input formats / upload content validation policy"
  - id: MD-2
    status: open
    summary: "No TD on test strategy for queue consumer, worker and FFmpeg pipeline"
  - id: OQ-1
    status: open
    summary: "TD-01 pending — Processing Queue Technology"
  - id: OQ-2
    status: open
    summary: "TD-02 pending — Upload Protocol for up to 10GB with Resume"
  - id: OQ-3
    status: open
    summary: "TD-03 pending — Bucket and Object Key Layout"
  - id: OQ-4
    status: open
    summary: "TD-04 pending — Storage Endpoint Resolution for Presigned URLs"
  - id: OQ-5
    status: open
    summary: "TD-05 pending — Local MinIO Image Source"
  - id: OQ-6
    status: open
    summary: "TD-06 pending — Video Worker Runtime Topology"
  - id: OQ-7
    status: open
    summary: "TD-07 pending — FFmpeg Integration and Input Access"
  - id: OQ-8
    status: open
    summary: "TD-08 pending — Unique Public Video Identifier (URL Slug)"
  - id: OQ-9
    status: open
    summary: "TD-09 pending — Playback Format for Streaming"
  - id: OQ-10
    status: open
    summary: "TD-10 pending — Delivery Mechanism for Streaming and Download"
  - id: OQ-11
    status: open
    summary: "TD-11 pending — Video Status Model"
  - id: OQ-12
    status: open
    summary: "TD-12 pending — Processing Failure and Abandoned-Upload Policy"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

- **AMB-1** — Subproject boundary is undefined. `## Scope` states "_The phase body names no subproject paths explicitly._", yet five TDs are `Scope: Cross-layer` (TD-02 upload protocol with resume, TD-08 URL slug, TD-09 playback format, TD-10 delivery, TD-11 status model), and resumable multipart upload plus a streaming player both require a client-side implementation. There is no `## UI Inventory`, and `## Non-UI / Deferred Capabilities` is `_None._`. So it is unclear whether phase 03 ships `next-frontend/` screens (upload page, player, download button) or is backend-only with the UI deferred to phase 04. Explicit choice: (a) backend-only. Record the upload, playback and download UI as `deferred` rows in `## Non-UI / Deferred Capabilities`, and verify the deliverable "streaming funcionando" through API/E2E (presigned URL + HTTP Range) instead of a player; (b) FE in scope. Run `/screen-inventory phase-03-videos`, then rerun `/plan-context phase-03-videos`. This also activates the shared-types contract-sync check (Decisão #29).
- **AMB-2** — The access policy for "Reprodução via streaming" and "Download do vídeo pelo usuário" is not specified. The project overview says anonymous users watch freely, but phase 03 has no publication concept yet, since public/unlisted belongs to phase 04. Several questions are open. Can anonymous users stream and download a `ready` video in phase 03, or only its owner until phase 04 adds publication? Is download allowed for anonymous users at all? What do the endpoints return for a video that is not `ready` (404 vs 409 vs domain error code under phase-02-auth/TD-07)? Explicit choice: define the access matrix (actor × processing state × operation) in the scope or in TD-10 via `/plan-resolve`.
- **AMB-3** — "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload" does not say what the draft row contains or who owns it. (1) The owner FK is unclear: `User` or the channel created in phase 02 (phase-02-auth/TD-10 handle). Phase 04 is "Gerenciamento de Vídeos e Canal", so picking the wrong owner forces a migration there. (2) It is unclear which fields are required at initiate (title supplied by the client? defaulted from the filename? original filename, declared size, MIME). Explicit choice: specify the ownership relation and the initiate payload / default values.
- **AMB-4** — "Processamento automático do vídeo após upload (extração de duração e metadados)" leaves "metadados" open. It is unclear which fields are extracted and persisted on the video entity (duration only? width/height, codec, container, bitrate, file size, fps?). Without this list, the entity columns, the worker output contract and the integration tests cannot be specified. Explicit choice: enumerate the metadata fields to persist.
- **AMB-5** — "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance" gives no measurable criterion for "sem impacto na performance" (API memory ceiling? no request bytes through the API process? latency of concurrent requests during upload?). The deliverable "upload de até 10GB funcional" gives no verification method either (a real 10GB E2E is impractical in CI). Explicit choice: define the acceptance criterion and how it is verified (e.g., "API never proxies upload bytes" asserted structurally + multipart flow tested with a small part size).

### Missing Decisions

- **MD-1** — No TD decides the input acceptance policy for uploads. Open points: which containers/codecs are accepted, whether MIME is validated client-declared or by probing (ffprobe), and what happens to a 10GB upload of a non-video file (rejected at initiate by declared type, or only at processing → `failed`). This affects TD-02 (initiate contract), TD-07 (probe step) and TD-12 (failure policy). Explicit choice: run `/research phase-03-videos` to add a TD covering upload content validation (Backend scope).
- **MD-2** — This phase introduces the first queue consumer, worker process and external-binary (FFmpeg) pipeline. `## Testing Requirements` explicitly says "_Queue consumers / workers are not in the checklist above_" and gives no required layers. Still undecided: test layer and fixtures for the job processor (unit with mocked FFmpeg vs integration against real ffmpeg + MinIO + broker), test-time infra for the broker and object storage (Compose services vs testcontainers vs in-memory fakes), and the size of the sample media fixtures. Explicit choice: run `/research phase-03-videos` to add a TD on worker/queue/storage test strategy, or extend `testing-guide-nestjs-project` and rerun `/plan-context`.

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

- **OQ-1** — TD-01 pending — Processing Queue Technology. Resolution: fill the **Decision:** field of TD-01 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-2** — TD-02 pending — Upload Protocol for up to 10GB with Resume. Resolution: fill the **Decision:** field of TD-02 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-3** — TD-03 pending — Bucket and Object Key Layout. Resolution: fill the **Decision:** field of TD-03 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-4** — TD-04 pending — Storage Endpoint Resolution for Presigned URLs (Docker vs host). Resolution: fill the **Decision:** field of TD-04 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-5** — TD-05 pending — Local MinIO Image Source. Resolution: fill the **Decision:** field of TD-05 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-6** — TD-06 pending — Video Worker Runtime Topology. Resolution: fill the **Decision:** field of TD-06 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-7** — TD-07 pending — FFmpeg Integration and Input Access. Resolution: fill the **Decision:** field of TD-07 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-8** — TD-08 pending — Unique Public Video Identifier (URL Slug). Resolution: fill the **Decision:** field of TD-08 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-9** — TD-09 pending — Playback Format for Streaming. Resolution: fill the **Decision:** field of TD-09 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-10** — TD-10 pending — Delivery Mechanism for Streaming and Download. Resolution: fill the **Decision:** field of TD-10 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-11** — TD-11 pending — Video Status Model. Resolution: fill the **Decision:** field of TD-11 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.
- **OQ-12** — TD-12 pending — Processing Failure and Abandoned-Upload Policy. Resolution: fill the **Decision:** field of TD-12 in `docs/decisions/technical-decisions-phase-03-videos.md`, then re-run `/plan-validate phase-03-videos`.

### UI Coverage Gaps

_None._ _(`## UI Inventory` absent — check not applicable.)_

## Resolved Issues

_No issues resolved yet._
