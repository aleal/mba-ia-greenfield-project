---
scope_type: ad-hoc
related_phases: [3]
status: decided
date: 2026-12-01
scope_description: "Replacement source for the local MinIO image after the last official MinIO image became unpullable (supersedes phase-03-videos/TD-05), carrying over the storage-init bucket bootstrap."
---

# Technical Decisions — Local MinIO Image Source (Chainguard rebuild)

_Subprojects in scope:_

- `nestjs-project/` — owns `compose.yaml`, where the `minio` and `storage-init` services live (SI-03.3 of phase 03). The single TD below covers it.
- `next-frontend/` — no open decision: the local object-storage image is dev infrastructure and does not touch the frontend. The browser still reaches MinIO only via presigned URLs signed for `S3_PUBLIC_ENDPOINT` (phase-03-videos/TD-04), which does not change.

**Inherited, not reopened:** MinIO is the local S3 stand-in (architecture diagram; phase-03-videos preamble). Production uses S3. The S3 env contract (phase-03-videos/TD-04, including `S3_BUCKET=streamtube-videos` from its PB-8 revision) and the local stale-upload expiry `MINIO_API_STALE_UPLOADS_EXPIRY=48h` (phase-03-videos/TD-12 revisions) stay as they are.

---

## TD-01: Local MinIO Image Source — Chainguard rebuild pinned by digest (supersedes phase-03-videos/TD-05)

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** phase-03-videos/TD-05 chose **Option A** (pin the last official MinIO image). Its trade-off was a frozen but official artifact with no third-party trust and no build step, accepting no future CVE fixes because MinIO is a dev-only container. Implementing SI-03.3 showed that Option A **cannot be met**. On 2026-12-01, `docker manifest inspect` returned `denied: requested access to the resource is denied` for `minio/minio` on Docker Hub and `no such manifest` for `quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z` (401 on pull, per `progress.md`). No official MinIO server image can be downloaded any more, so TD-05's premise, "an official image exists to pin", is gone. TD-05's other options remain. The new constraint is that the image must be **pullable today and reproducible**, and that the plan's existing contracts must still hold: the `mc ready local` healthcheck (needs `sh` + `mc`), `MINIO_API_STALE_UPLOADS_EXPIRY`, a named data volume, and port `9000`.

Facts checked locally on 2026-12-01 against `cgr.dev/chainguard/minio@sha256:3d31f083d667321d205e35b7aa3cb924677b65428b52843d158a38c2a204070a`:
- The digest resolves to an OCI image index (multi-arch: `linux/amd64` + `linux/arm64`).
- `minio --version` → `RELEASE.2026-11-23T00-10-37Z` (commit `dd3f3fa6…`). This is a release well past the frozen 2025-09 build, so `MINIO_API_STALE_UPLOADS_EXPIRY` (documented on MinIO's main branch, per TD-12) is present.
- Entrypoint `/usr/bin/minio`, **no default `Cmd`**, so compose must pass `server /data …` explicitly. The image runs as user `65532` (nonroot).
- `/usr/bin/sh` and `/usr/bin/mc` are present (mc reports `DEVELOPMENT.GOGET`, a source build), so `mc ready local` keeps working. `/data` exists with mode `0777`, so a fresh named volume mounted there is writable by the nonroot user.
- Chainguard's free tier publishes **only `latest`**, so pinning must be by digest. A release tag cannot be used.

**Options:**

### Option A: Chainguard community rebuild, pinned by digest (`cgr.dev/chainguard/minio@sha256:3d31f0…`)
- `compose.yaml` references the image by digest. A comment records the MinIO release it contains (`RELEASE.2026-11-23T00-10-37Z`), the date it was checked, and why it is pinned this way (no official image exists, and the free tier is `latest`-only). Bumping means resolving the new `latest` digest and re-running the Compose smoke.
- **Pros:** Pullable now with no build step. Byte-for-byte reproducible for every developer (a digest is stronger than the release tag TD-05 relied on). The MinIO release is current, so it includes recent fixes and the stale-upload env. Multi-arch (Apple Silicon and x86). Keeps the `sh` + `mc` healthcheck from the plan.
- **Cons:** A third-party supply chain: we trust Chainguard's build. The digest is opaque, so the release has to be documented in a comment. Chainguard's free tier may garbage-collect old digests or change its policy, which would break the pin and force a re-pin (the same failure class that just hit TD-05, though with a live upstream to re-pin against). Defaults differ from upstream docs (no `Cmd`, nonroot user), and `mc` is an untagged dev build.

### Option B: Build from source in-repo (`build:` in compose from a pinned upstream MinIO commit)
- A Dockerfile in the repo builds MinIO (and `mc`, for the healthcheck) from a pinned upstream commit or release tag, and compose builds it on first `up`.
- **Pros:** No registry dependency at all, so it survives any future registry or policy change. Full provenance. This is the distribution path MinIO itself now points community users to.
- **Cons:** A Go toolchain build on every fresh checkout and on CI (slow first `docker compose up`). The team has to maintain the Dockerfile and both upstream pins. Heavy for a dev-only S3 stand-in that production never runs.

**Recommendation:** **Option A (Chainguard, pinned by digest)**. The only thing that killed TD-05's choice was availability. Option A restores a zero-build, reproducible, dev-only image and also fixes TD-05's accepted weakness (frozen, no CVE fixes). The one new risk is that the digest could disappear from Chainguard's free tier. That risk is bounded: a re-pin is a one-line change plus the smoke, and Option B remains the documented fallback if Chainguard ever stops serving the image. Paying B's build cost up front to insure a dev convenience against that risk is not worth it now.

Carried over from phase-03-videos/TD-05 (its 2026-12-01 `storage-init` revision; restated here so it stays in the active set when TD-05 is superseded). The local bucket `S3_BUCKET` is created by a one-shot **`storage-init`** service in `compose.yaml`:
- **Image:** official `amazon/aws-cli`, pinned to a specific **2.x tag** (never `latest`). `amazon/aws-cli:2.43.1` was pulled successfully in the SI-03.3 smoke.
- **Command:** `aws s3api create-bucket` against MinIO, with `--endpoint-url` set to the Compose service name (`http://minio:9000`).
- **Ordering:** it runs after `minio` is `service_healthy`.
- **Idempotency:** `BucketAlreadyOwnedByYou` counts as success.
- **Dependents:** `nestjs-api` and the worker depend on it with `condition: service_completed_successfully`.
- **No app-side creation:** the application **never** creates buckets. In production the infrastructure provisions the bucket and its lifecycle rule (phase-03-videos/TD-12). Tests create their own test bucket (phase-03-videos/TD-14).

Rationale (unchanged from TD-05): creating the bucket at boot would need bucket-admin permission on the API credential, plus a code path that never runs in production.

**Not carried over:** TD-05's PB-8 revision, which pinned MinIO to the `RELEASE.2025-09-…` tag, dies with Option A of TD-05. Its aws-cli half (a specific 2.x tag) is restated above. TD-12's PB-8 revision, which checks the stale-upload env "on the 2025-09 tag", should be read as checking it on the digest above.

**Notes:** supersedes phase-03-videos/TD-05. This changes the Option itself (TD-05's Option A, "pin the last official image", to the former Option B, Chainguard), so it is a Supersede, not a Revision.

**Decision:** A (Chainguard community rebuild `cgr.dev/chainguard/minio` pinned by digest `sha256:3d31f083d667321d205e35b7aa3cb924677b65428b52843d158a38c2a204070a`, MinIO `RELEASE.2026-11-23T00-10-37Z`, with the `storage-init` bucket bootstrap carried over from phase-03-videos/TD-05)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Repo-wide | Local MinIO image source (supersedes phase-03-videos/TD-05) | A — Chainguard rebuild pinned by digest, with storage-init carried over | A |
