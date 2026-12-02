# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 2/26 completed

### SI-03.1 — Infra: dependências, ffmpeg e Redis no ambiente local
- **Status:** completed
- **Tests:** no tests (Infra — ACs verificados manualmente: ffmpeg/ffprobe -version rc=0; redis appendonly=yes, maxmemory-policy=noeviction; chave persiste após `docker compose restart redis`; 5 deps no package.json)
- **Observations:**
  - `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` e `@aws-sdk/lib-storage` fixados com versão exata `3.1183.0` (`--save-exact`) para garantir a mesma versão; `@nestjs/bullmq ^12.0.2` e `bullmq ^6.7.10` com caret, conforme library-refs.
  - Imagem do ffmpeg da distro (Debian bookworm): ffmpeg 5.1.9.
  - `TaskCreate` não estava disponível nesta sessão; o progress.md é o único rastreador das SIs.

### SI-03.2 — Configurar namespaces de storage, fila e worker
- **Status:** completed
- **Tests:** 31/31 passing (env.validation.integration-spec.ts, video-infra.config.spec.ts)
- **Observations:**
  - Fatores `registerAs` têm fallback próprio para os defaults (mesmos valores do Joi), seguindo o padrão de `mail.config.ts`/`database.config.ts` — o `ConfigModule` só injeta defaults validados em `process.env` para chaves ausentes.
  - `REDIS_HOST`/`REDIS_PORT` adicionadas ao `.env`/`.env.example` além das chaves listadas no plano (PB-15). Credenciais locais do MinIO: `S3_ACCESS_KEY_ID=streamtube`, `S3_SECRET_ACCESS_KEY=streamtube-secret`, `S3_REGION=us-east-1`.
  - `requiredEnv` do `env.validation.integration-spec.ts` estendido com as novas chaves obrigatórias para não quebrar os casos existentes de `SWAGGER_ENABLED`.

### SI-03.3 — Infra: MinIO e storage-init no Compose
- **Status:** pending
- **Tests:** —
- **Observations:**
  - **BLOQUEADO (2026-12-01):** a imagem oficial do servidor MinIO não está disponível — `minio/minio` retorna 404 no Docker Hub (o namespace `minio/` não tem mais o repo do servidor), `quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z` exige autenticação (401) e não existe em `ghcr.io`. O pin do plano ("última release oficial de 2025-09") não é atendível; aguardando decisão do usuário. Nenhuma alteração do SI foi aplicada.
  - `amazon/aws-cli:2.43.1` (tag 2.x específica) foi puxada com sucesso no smoke — candidata para o `storage-init`.

### SI-03.4 — Suporte de teste: fixtures de vídeo e helpers de storage e fila
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.5 — Criar entidade Video e migration da tabela videos
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.6 — Declarar exceções de domínio do catálogo de vídeo
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.7 — Criar StorageModule com clientes interno/público e operações multipart
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.8 — Estender o storage com operações de objeto, upload de saídas e URLs pré-assinadas
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.9 — Criar QueueModule com a fila video-processing e o produtor do job
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.10 — Implementar o canal do usuário e as transições condicionais do vídeo
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.11 — Criar gerador de slug e detector de assinatura de container
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.12 — Endpoint POST /videos (initiate)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.13 — Endpoint GET /videos/:slug (status do dono)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.14 — Endpoint GET /videos/:slug/upload/parts
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.15 — Endpoint POST /videos/:slug/upload/part-urls
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.16 — Implementar a fase de storage do complete (multipart, retomada, tamanho e assinatura)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.17 — Endpoint POST /videos/:slug/upload/complete
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.18 — Endpoint POST /videos/:slug/reprocess
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.19 — Endpoint GET /videos/:slug/playback (URL de streaming)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.20 — Endpoint GET /videos/:slug/download (URL de download)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.21 — Regenerar openapi.json com os endpoints de vídeo
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.22 — Criar topologia do worker: entrypoint, WorkerModule, scratch e container
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.23 — Implementar ffprobe e a análise do probe (aceitação, seleção de streams e metadados)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.24 — Implementar ffmpeg do worker (thumbnail e playback.mp4)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.25 — Implementar VideoProcessor (consumo do job, saídas e transições finais)
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.26 — E2E do pipeline completo (upload → processamento → streaming e download)
- **Status:** pending
- **Tests:** —
- **Observations:** none
