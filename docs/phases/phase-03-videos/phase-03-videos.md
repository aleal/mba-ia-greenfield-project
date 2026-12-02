---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-01T21:36:15-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-01T21:36:15-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-02T14:59:26-03:00"
  docs/decisions/technical-decisions-minio-local-image-chainguard.md: "2026-12-02T14:59:26-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-01T15:52:26-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no `nestjs-project` o serviço de armazenamento de arquivos (vídeos e thumbnails) e o serviço de processamento em segundo plano (filas), com upload de vídeos de até 10GB sem impacto na performance, pré-cadastro automático do vídeo como rascunho ao iniciar o upload, processamento automático após o upload (extração de duração e metadados), geração automática de thumbnail a partir de um frame, URL única por vídeo sem conflito, reprodução via streaming e download pelo usuário — de modo que o upload de até 10GB, o processamento automático, o streaming e as URLs únicas funcionem e sejam verificáveis por testes de API/E2E (a UI fica para uma fase futura).

---

## Step Implementations

### SI-03.1 — Infra: dependências, ffmpeg e Redis no ambiente local

**Description:** Instala as bibliotecas da fila e do storage, coloca o ffmpeg na imagem de dev/test e sobe o Redis persistente no Compose — base de infraestrutura de todos os SIs seguintes.

**Technical actions:**

1. Instalar no container `nestjs-api` as dependências `@nestjs/bullmq`, `bullmq`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` e `@aws-sdk/lib-storage`, com os três pacotes `@aws-sdk/*` fixados na **mesma versão** (per `phase-03-videos/TD-01`, `phase-03-videos/TD-02`, `phase-03-videos/TD-04`, `phase-03-videos/TD-15`; library-refs `@nestjs/bullmq`, `@aws-sdk/lib-storage`).
2. Adicionar o pacote `ffmpeg` da distro ao `apt install` do `nestjs-project/Dockerfile.dev` — imagem única de dev/test e do worker nesta fase; Dockerfiles de produção ficam fora do escopo (per `phase-03-videos/TD-14`, item 1 e revisão PB-11; `phase-03-videos/TD-06`, revisão PB-11; `phase-03-videos/TD-07`, revisão PB-11).
3. Adicionar ao `nestjs-project/compose.yaml` o serviço `redis` com a imagem `redis:7.4-alpine`, `appendonly yes`, `maxmemory-policy noeviction`, **volume nomeado** para os dados e healthcheck (per `phase-03-videos/TD-01`, revisões AMB-13 e P-1; library-refs `bullmq`).
4. Fazer `nestjs-api` depender de `redis` com `condition: service_healthy` (regra de rede Docker do `CLAUDE.md`: outros serviços alcançam o Redis pelo nome `redis`).

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose exec nestjs-api ffprobe -version` e `docker compose exec nestjs-api ffmpeg -version` saem com código 0.
- `docker compose exec redis redis-cli CONFIG GET appendonly` retorna `yes` e `CONFIG GET maxmemory-policy` retorna `noeviction`.
- Uma chave gravada no Redis continua presente depois de `docker compose restart redis`.
- `nestjs-project/package.json` lista as cinco dependências, com `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` e `@aws-sdk/lib-storage` na mesma versão.

---

### SI-03.2 — Configurar namespaces de storage, fila e worker

**Description:** Cria as configurações tipadas `storage`, `queue` e `worker` e valida todas as novas chaves de ambiente no boot, seguindo o padrão `registerAs` + Joi herdado da fase 01.

**Technical actions:**

1. Criar `src/config/storage.config.ts` — `registerAs('storage', ...)` com `endpoint` (`S3_ENDPOINT`), `publicEndpoint` (`S3_PUBLIC_ENDPOINT`), `region` (`S3_REGION`), `accessKeyId` (`S3_ACCESS_KEY_ID`), `secretAccessKey` (`S3_SECRET_ACCESS_KEY`), `bucket` (`S3_BUCKET`), `forcePathStyle` (`S3_FORCE_PATH_STYLE`), `uploadPartUrlTtlSeconds` (`UPLOAD_PART_URL_TTL_SECONDS`) e `deliveryUrlTtlSeconds` (`DELIVERY_URL_TTL_SECONDS`) (per `phase-03-videos/TD-04`; `phase-03-videos/TD-02`, revisão PB-6; `phase-03-videos/TD-10`, revisão do nome da chave; `phase-01-configuracao-base/TD-03`).
2. Criar `src/config/queue.config.ts` — `registerAs('queue', ...)` com a conexão Redis (host = serviço `redis` do Compose) e `enqueueTimeoutMs` (`QUEUE_ENQUEUE_TIMEOUT_MS`) (per `phase-03-videos/TD-01`, revisão PB-13) — e `src/config/worker.config.ts` — `registerAs('worker', ...)` com `scratchDir` (`WORKER_SCRATCH_DIR`) e `inputUrlTtlSeconds` (`WORKER_INPUT_URL_TTL_SECONDS`) (per `phase-03-videos/TD-15`; `phase-03-videos/TD-07`, revisão PB-12). A conexão Redis usa `REDIS_HOST` (padrão `redis`) e `REDIS_PORT` (padrão `6379`), validadas no Joi do `env.validation` (per `phase-03-videos/TD-01`, revisão PB-15).
3. Estender `src/config/env.validation.ts`: `S3_ENDPOINT` e `S3_PUBLIC_ENDPOINT` URI obrigatórias; `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` e `WORKER_SCRATCH_DIR` obrigatórias; `S3_FORCE_PATH_STYLE` ∈ `'true' | 'false'`; `UPLOAD_PART_URL_TTL_SECONDS` inteiro `min(60)` `max(604800)` `default(3600)`; `DELIVERY_URL_TTL_SECONDS` inteiro positivo `default(3600)` **`max(604800)`** (teto do SigV4, nota não bloqueante da validação, iteração 17 item 1); `WORKER_INPUT_URL_TTL_SECONDS` inteiro positivo `max(604800)` `default(21600)`; `QUEUE_ENQUEUE_TIMEOUT_MS` inteiro positivo `default(5000)`; chave Redis conforme PB-15 (per `phase-01-configuracao-base/TD-02`; `phase-03-videos/TD-02`, revisão PB-6; `phase-03-videos/TD-10`; `phase-03-videos/TD-04`, revisão PB-12; `phase-03-videos/TD-01`, revisão PB-13).
4. Registrar `storageConfig`, `queueConfig` e `workerConfig` no `load` do `ConfigModule.forRoot` do `AppModule` e documentar as chaves em `.env.example` e `.env`: `S3_ENDPOINT=http://minio:9000` (nome do serviço no Compose), `S3_PUBLIC_ENDPOINT=http://localhost:9000` (alcançável fora do Compose), `S3_BUCKET=streamtube-videos`, `S3_FORCE_PATH_STYLE=true`, `WORKER_SCRATCH_DIR=/var/lib/streamtube/scratch`, `UPLOAD_PART_URL_TTL_SECONDS=3600`, `DELIVERY_URL_TTL_SECONDS=3600`, `WORKER_INPUT_URL_TTL_SECONDS=21600`, `QUEUE_ENQUEUE_TIMEOUT_MS=5000` (per `phase-03-videos/TD-04`, revisão PB-8; `phase-03-videos/TD-15`, revisão PB-8; regra de rede Docker do `CLAUDE.md`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: chaves obrigatórias, limites de TTL e defaults | `src/config/env.validation.integration-spec.ts` |
| `storageConfig` / `queueConfig` / `workerConfig` | Unit: parsing de tipos (`'true'` → `true`, números) e defaults | `src/config/video-infra.config.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Boot com `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET` ou `WORKER_SCRATCH_DIR` ausente falha com erro de validação do Joi.
- `UPLOAD_PART_URL_TTL_SECONDS=59` e `UPLOAD_PART_URL_TTL_SECONDS=604801` são rejeitados no boot; `60` e `604800` são aceitos.
- `DELIVERY_URL_TTL_SECONDS=604801` e `WORKER_INPUT_URL_TTL_SECONDS=604801` são rejeitados no boot.
- Sem `DELIVERY_URL_TTL_SECONDS`, `WORKER_INPUT_URL_TTL_SECONDS` e `QUEUE_ENQUEUE_TIMEOUT_MS`, a configuração resolve `3600`, `21600` e `5000`.
- `S3_FORCE_PATH_STYLE=yes` é rejeitado no boot.

---

### SI-03.3 — Infra: MinIO e storage-init no Compose

**Description:** Sobe o MinIO como stand-in local do S3 e o serviço one-shot que cria o bucket, sem que a aplicação crie buckets ou regras de lifecycle.

**Technical actions:**

1. Adicionar ao `nestjs-project/compose.yaml` o serviço `minio` com a imagem **`cgr.dev/chainguard/minio@sha256:3d31f083d667321d205e35b7aa3cb924677b65428b52843d158a38c2a204070a`** (rebuild comunitário da Chainguard, MinIO `RELEASE.2026-11-23T00-10-37Z`, multi-arch `linux/amd64` + `linux/arm64`), **fixada por digest** — o free tier da Chainguard só publica `latest`, então não há tag de release; nunca `latest`. Comentário no `compose.yaml` registrando a release contida no digest, a data da conferência (2026-12-01) e o porquê do pin (não existe mais imagem oficial do MinIO baixável; stand-in de S3 só para dev, nunca exposto à internet; para atualizar, resolver o novo digest de `latest` e repetir o smoke do Compose). A imagem tem entrypoint `/usr/bin/minio` **sem `Cmd` padrão**, então o serviço passa `command: server /data` explicitamente; roda como usuário nonroot `65532`, com o volume nomeado montado em `/data` (gravável pelo nonroot). Healthcheck `mc ready local` (a imagem tem `sh` e `mc`). Porta `9000` publicada (alvo de `S3_PUBLIC_ENDPOINT`), credenciais iguais a `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` e `MINIO_API_STALE_UPLOADS_EXPIRY=48h` com o intervalo de limpeza no padrão — a conferência da revisão PB-8 de TD-12 passa a ser feita nesse digest (per `minio-local-image-chainguard/TD-01`; `phase-03-videos/TD-12`, revisões da expiração local e PB-8).
2. Adicionar o serviço one-shot `storage-init` com uma **tag 2.x específica** de `amazon/aws-cli` (`amazon/aws-cli:2.43.1`, puxada com sucesso no smoke; nunca `latest`), rodando `aws s3api create-bucket --bucket "$S3_BUCKET" --endpoint-url http://minio:9000` e tratando `BucketAlreadyOwnedByYou` como sucesso; depende de `minio` com `condition: service_healthy` (per `minio-local-image-chainguard/TD-01`, `storage-init` herdado da revisão de phase-03-videos/TD-05).
3. Fazer `nestjs-api` depender de `storage-init` com `condition: service_completed_successfully` (o worker recebe a mesma dependência em SI-03.22) (per `minio-local-image-chainguard/TD-01`, `storage-init`).
4. Atualizar `nestjs-project/CLAUDE.md`: novos serviços (`redis`, `minio`, `storage-init`) com as checagens de prontidão, a origem da imagem do `minio` (Chainguard fixada por digest, e como re-fixar), e a regra de que, em produção, o bucket e a regra de lifecycle `AbortIncompleteMultipartUpload` de 2 dias são **responsabilidade da infraestrutura** — a aplicação não chama `CreateBucket` nem `PutBucketLifecycleConfiguration` (per `phase-03-videos/TD-12`, revisão de responsabilidade; `minio-local-image-chainguard/TD-01`).

**Tests:** _(empty — Infra)_

**Dependencies:** SI-03.1 (mesmo `compose.yaml` e serviço `redis`), SI-03.2 (chaves `S3_*` no `.env`)

**Acceptance criteria:**

- Depois de `docker compose up -d`, `docker compose ps` mostra `minio` saudável e `storage-init` encerrado com código 0.
- O bucket `streamtube-videos` existe no MinIO depois do `storage-init`.
- Rodar `docker compose up storage-init` uma segunda vez também termina com código 0 (bucket já existente conta como sucesso).
- `docker compose exec minio env` mostra `MINIO_API_STALE_UPLOADS_EXPIRY=48h`.
- No `compose.yaml`, a imagem do `minio` é `cgr.dev/chainguard/minio@sha256:3d31f083d667321d205e35b7aa3cb924677b65428b52843d158a38c2a204070a` (fixada por digest) e a do `storage-init` é uma tag 2.x específica de `amazon/aws-cli`; nenhuma usa `latest`.
- `docker compose exec minio minio --version` reporta `RELEASE.2026-11-23T00-10-37Z`.

---

### SI-03.4 — Suporte de teste: fixtures de vídeo e helpers de storage e fila

**Description:** Entrega as fixtures de mídia commitadas e os helpers que isolam storage e fila nos testes de integração/E2E, conforme a estratégia de teste da fase.

**Technical actions:**

1. Criar o script commitado `nestjs-project/scripts/generate-video-fixtures.sh`, que usa as fontes sintéticas do ffmpeg (`testsrc2` + `sine`, 2 s, 320×180) para gerar `h264-aac.mp4` (sem faststart, caminho de remux), `vp9-opus.webm` (caminho de transcode), `audio-only.m4a` (passa na assinatura, falha no ffprobe), `cover-art-only.m4a` (áudio com capa `attached_pic`, caso da revisão IC-10), `image.jpg`, `truncated.mp4` (corrompido) e `not-video.pdf` (falha na assinatura) (per `phase-03-videos/TD-14`, item 2; `phase-03-videos/TD-13`, revisão IC-10).
2. Rodar o script uma vez e commitar os arquivos em `nestjs-project/test/fixtures/video/` (total < 1 MB); os testes nunca geram fixtures em tempo de execução (per `phase-03-videos/TD-14`, item 2).
3. Criar `src/test/storage.ts` — cria um bucket **só de teste** no setup e remove as chaves por suíte (per `phase-03-videos/TD-14`, item 3).
4. Adicionar a `src/test/storage.ts` o helper que envia uma requisição pré-assinada (assinada para `S3_PUBLIC_ENDPOINT`) ao endpoint interno `S3_ENDPOINT` **preservando o header `Host` original** da URL assinada, sem `/etc/hosts` nem alias de rede (per `phase-03-videos/TD-14`, revisão IC-1).
5. Criar `src/test/queue.ts` — `prefix` BullMQ único por execução de teste e `queue.obliterate({ force: true })` para o `beforeEach` (per `phase-03-videos/TD-14`, item 3; library-refs `bullmq`).

**Tests:** _(empty — suporte de teste; exercitado pelas suítes de integração e E2E de SI-03.7 em diante)_

**Dependencies:** SI-03.1 (ffmpeg e libs), SI-03.2 (config de storage e fila), SI-03.3 (MinIO)

**Acceptance criteria:**

- `nestjs-project/test/fixtures/video/` contém as sete fixtures listadas, somando menos de 1 MB.
- `ffprobe` sobre `h264-aac.mp4` reporta vídeo H.264 320×180 e áudio AAC com duração de 2 s (±0,1 s), e sobre `vp9-opus.webm` reporta VP9 + Opus.
- `ffprobe` sobre `cover-art-only.m4a` reporta só streams de vídeo com `disposition.attached_pic = 1`.
- Rodar o script de novo regenera as fixtures sem erro.
- Uma URL pré-assinada de `PutObject` para o bucket de teste, enviada pelo helper com o `Host` original, grava o objeto no MinIO.

---

### SI-03.5 — Criar entidade Video e migration da tabela videos

**Description:** Materializa a entidade `Video` e a tabela `videos` exatamente como em `### Data Model → Video`, compartilhada entre API e worker.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` — entidade `Video` (tabela `videos`) com os campos, tipos e constraints de `### Data Model → Video`: `id` uuid atribuído pela aplicação (`@PrimaryColumn`), `slug` `varchar(11)` unique, `channel_id` com `@ManyToOne(() => Channel)`, `title` `varchar(100)`, `processing_status` enum default `draft`, `processing_error_code` varchar nullable, `processing_attempt` default `0`, `upload_id` e `declared_size_bytes` not null, `size_bytes` nullable, `original_key` not null, `playback_key` / `thumbnail_key` e metadados nullable, `duration_seconds` `decimal(10,3)` (per `phase-03-videos/TD-11`, revisões do enum, AMB-4, AMB-7, IC-3, TD-11 P-7; `phase-03-videos/TD-02`, revisões PB-4, PB-5; `phase-03-videos/TD-03`, revisão; `phase-03-videos/TD-08`; `phase-03-videos/TD-12`, revisão AMB-14).
2. Declarar junto à entidade as constantes tipadas `VideoProcessingStatus` (`draft`, `processing`, `ready`, `failed`) e `VideoProcessingErrorCode` (`INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`, `PROCESSING_ERROR`), únicas fontes desses valores para API e worker (per `phase-03-videos/TD-06`; `phase-03-videos/TD-11`).
3. Gerar `src/database/migrations/{timestamp}-CreateVideos.ts` com o tipo `videos_processing_status_enum`, a tabela, a unique de `slug` e a FK `channel_id` → `channels.id` `ON DELETE NO ACTION`, com `down` simétrico (per `phase-03-videos/TD-02`, revisão TD-02 P-7).
4. Atualizar `cleanAllTables` em `src/test/create-test-data-source.ts` para apagar `videos` antes de `channels`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: constraints (unique `slug`, FK `channel_id`, not null), defaults (`draft`, `0`), `decimal(10,3)` | `src/videos/entities/video.entity.integration-spec.ts` |
| `CreateVideos` migration | Integration: `up` cria tabela/enum/FK, `down` remove | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Inserir um vídeo sem `processing_status` e sem `processing_attempt` persiste `draft` e `0`.
- Inserir dois vídeos com o mesmo `slug` viola a unique.
- Inserir um vídeo com `channel_id` inexistente viola a FK; apagar um canal com vídeos é recusado (`NO ACTION`).
- Inserir um vídeo sem `upload_id`, `declared_size_bytes` ou `original_key` viola not null; `size_bytes`, `playback_key`, `thumbnail_key` e metadados aceitam nulo.
- `duration_seconds = 2.0456` é persistido como `2.046` (escala 3).
- `npm run migration:run` seguido de `npm run migration:revert` deixa o banco sem a tabela `videos` e sem o tipo enum.

---

### SI-03.6 — Declarar exceções de domínio do catálogo de vídeo

**Description:** Cria as exceções de domínio de `### Error Catalog` sobre a `DomainException` existente, para que o filtro herdado produza o envelope e o status corretos.

**Technical actions:**

1. Criar `src/videos/exceptions/video.exceptions.ts` com uma subclasse de `DomainException` por código de `### Error Catalog`: `VIDEO_NOT_FOUND` (404), `VIDEO_NOT_IN_UPLOAD` (409), `UPLOAD_EXPIRED` (410), `INVALID_UPLOAD_PARTS` (400), `INVALID_SIZE` (422), `INVALID_CONTENT` (422), `VIDEO_NOT_REPROCESSABLE` (409), `VIDEO_NOT_READY` (409), `QUEUE_UNAVAILABLE` (503) e `STORAGE_UNAVAILABLE` (503), com mensagens sem detalhe técnico (per `phase-02-auth/TD-07`; `phase-03-videos/TD-02`, revisões AMB-11, IC-3, P-3; `phase-03-videos/TD-10`, revisões AMB-2, PB-3; `phase-03-videos/TD-11`, revisão IC-2; `phase-03-videos/TD-01`, revisão AMB-13).
2. Estender `src/common/filters/domain-exception.filter.spec.ts` com um caso por exceção nova (status + `error`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `DomainExceptionFilter` × exceções de vídeo | Unit: cada exceção → status HTTP e `error` do catálogo | `src/common/filters/domain-exception.filter.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Cada exceção de vídeo, capturada pelo filtro de domínio, produz `{ statusCode, error, message }` com o status e o `errorCode` de `### Error Catalog`.
- `StorageUnavailableException` e `QueueUnavailableException` produzem `message` genérica, sem nome de host, bucket, chave ou erro do SDK.

---

### SI-03.7 — Criar StorageModule com clientes interno/público e operações multipart

**Description:** Encapsula o S3/MinIO num módulo próprio: dois clientes (interno e público), as operações de multipart do upload e o mapeamento dos erros do SDK para erros tipados de storage.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` — dois `S3Client` a partir de `storageConfig`: o **interno** (`S3_ENDPOINT`), usado em toda chamada da API e do worker, e o **público** (`S3_PUBLIC_ENDPOINT`), usado **só** para assinar URLs entregues a clientes; ambos com `region`, credenciais e `forcePathStyle` (per `phase-03-videos/TD-04` e revisão AMB-8; library-refs `@aws-sdk/client-s3`).
2. Criar `src/storage/storage.errors.ts` — erros tipados e o mapeador do SDK: `NoSuchUpload` → `MultipartUploadNotFoundError`; `InvalidPart` / `InvalidPartOrder` / `EntityTooSmall` → `InvalidMultipartPartsError`; `NotFound` / `NoSuchKey` → `StorageObjectNotFoundError`; qualquer outro erro ou falha de rede → `StorageUnavailableError` carregando o erro original só para log (per `phase-03-videos/TD-02`, revisões AMB-11, P-3 e EntityTooSmall; `phase-03-videos/TD-04`, revisão P-3).
3. Criar `src/storage/storage.service.ts` com as operações de multipart pelo cliente interno: `createMultipartUpload(key, contentType)` → `uploadId`; `listParts(key, uploadId)` agregando **todas as páginas** do `ListParts` em `{ partNumber, etag, sizeBytes }[]`; `probeUpload(key, uploadId)` = `ListParts` com `MaxParts: 1`; `completeMultipartUpload(key, uploadId, parts)` (per `phase-03-videos/TD-02`, revisões AMB-10, PB-2, PB-7; library-refs `@aws-sdk/client-s3`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `mapS3Error` | Unit: cada nome de erro do SDK → erro tipado; erro desconhecido → `StorageUnavailableError` | `src/storage/storage.errors.spec.ts` |
| `StorageService` (multipart) | Integration: MinIO real, bucket de teste | `src/storage/storage.service.integration-spec.ts` |

**Dependencies:** SI-03.2 (config `storage`), SI-03.3 (MinIO), SI-03.4 (bucket de teste)

**Acceptance criteria:**

- `createMultipartUpload` seguido do envio de duas partes e de `listParts` devolve as duas partes com `partNumber`, `etag` e `sizeBytes` corretos.
- Com mais partes do que cabem numa página do `ListParts`, `listParts` devolve todas as partes.
- `completeMultipartUpload` com as partes corretas monta o objeto na chave pedida.
- `listParts`, `probeUpload` e `completeMultipartUpload` sobre um upload abortado falham com `MultipartUploadNotFoundError`.
- `completeMultipartUpload` com um `etag` errado falha com `InvalidMultipartPartsError`.
- Com o endpoint interno inalcançável, qualquer operação falha com `StorageUnavailableError`.

---

### SI-03.8 — Estender o storage com operações de objeto, upload de saídas e URLs pré-assinadas

**Description:** Completa a superfície de storage usada pelo complete, pela entrega e pelo worker: leitura de cabeçalho e de bytes, remoção, upload das saídas via `lib-storage` e os três tipos de URL pré-assinada.

**Technical actions:**

1. Adicionar ao `StorageService` (cliente interno): `headObject(key)` → `{ sizeBytes }`; `readRange(key, start, end)` → `Buffer` via `GetObject` com `Range` (o complete usa `bytes=0-4095`); `deleteObject(key)` (per `phase-03-videos/TD-02`, revisão IC-3; `phase-03-videos/TD-13`; library-refs `@aws-sdk/client-s3`).
2. Adicionar `uploadFile(key, filePath, contentType)` — `Upload` de `@aws-sdk/lib-storage` com o cliente interno, `Body` = stream do arquivo, `ContentLength` do `stat`, `partSize` 64 MiB, `queueSize` 4 e `leavePartsOnError: false` (per `phase-03-videos/TD-15`; library-refs `@aws-sdk/lib-storage`).
3. Criar `src/storage/storage-presigner.service.ts` com `presignUploadParts(key, uploadId, partNumbers)` e `presignDelivery(key, options)` pelo cliente **público** — partes com `expiresIn` = `UPLOAD_PART_URL_TTL_SECONDS`; entrega (`GetObject`) com `expiresIn` = `DELIVERY_URL_TTL_SECONDS` e, no download, `ResponseContentDisposition: attachment; filename="{slug}.mp4"` — ambos devolvendo `expiresAt` (per `phase-03-videos/TD-02`, revisão PB-6; `phase-03-videos/TD-10`, revisões da validade e PB-1/PB-2; `phase-03-videos/TD-04`, revisão AMB-8; library-refs `@aws-sdk/s3-request-presigner`).
4. Adicionar `presignInternalRead(key)` pelo cliente **interno**, com `expiresIn` = `WORKER_INPUT_URL_TTL_SECONDS`, usado só pelo worker como entrada do ffprobe/ffmpeg; nenhuma URL interna é entregue a cliente (per `phase-03-videos/TD-04`, revisões AMB-8 e PB-12; `phase-03-videos/TD-07`, revisões AMB-8 e PB-12).
5. Exportar `StorageService` e `StoragePresignerService` pelo `StorageModule`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` (objeto + `uploadFile`) | Integration: MinIO real, bucket de teste | `src/storage/storage.service.integration-spec.ts` |
| `StoragePresignerService` | Integration: URLs exercitadas no MinIO pelo helper de `Host` preservado | `src/storage/storage-presigner.service.integration-spec.ts` |

**Dependencies:** SI-03.7

**Acceptance criteria:**

- `headObject` de uma chave existente devolve o tamanho; de uma chave ausente falha com `StorageObjectNotFoundError`.
- `readRange(key, 0, 4095)` sobre `h264-aac.mp4` devolve exatamente os primeiros 4096 bytes.
- `uploadFile` de um arquivo maior que 64 MiB grava o objeto com o tamanho e o `Content-Type` pedidos; o thumbnail sobe como `image/jpeg`.
- Uma URL de parte, enviada pelo helper com o `Host` original, aceita o `PUT` da parte e devolve um `ETag`; a URL é assinada para o host de `S3_PUBLIC_ENDPOINT`.
- Um `GET` com `Range: bytes=0-1023` numa URL de entrega devolve `206 Partial Content`; a URL de download responde com `Content-Disposition: attachment; filename="{slug}.mp4"`.
- `expiresAt` das URLs de parte e de entrega fica a `UPLOAD_PART_URL_TTL_SECONDS` / `DELIVERY_URL_TTL_SECONDS` do momento da assinatura.
- Uma URL de `presignInternalRead` é lida de dentro do container pelo host de `S3_ENDPOINT`, sem ajuste de `Host`.

---

### SI-03.9 — Criar QueueModule com a fila video-processing e o produtor do job

**Description:** Registra a conexão BullMQ e a fila de processamento e entrega o produtor do job com limite de tempo, usado pelo complete e pelo reprocess.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` — `BullModule.forRootAsync` com a conexão de `queueConfig` (host = serviço `redis`) e `BullModule.registerQueue` da fila `video-processing`, com a conexão da `Queue` do **produtor** em `enableOfflineQueue: false` (per `phase-03-videos/TD-01` e revisão PB-13; library-refs `@nestjs/bullmq`).
2. Criar `src/queue/video-processing.constants.ts` — nome da fila, nome do job (`process`) e o tipo do payload `{ videoId, attempt }`, compartilhados com o worker (per `phase-03-videos/TD-06`; `phase-03-videos/TD-12`, revisão AMB-14).
3. Criar `src/queue/video-processing.producer.ts` — `enqueue(videoId, attempt)` faz `queue.add('process', { videoId, attempt }, { jobId: \`${videoId}-${attempt}\`, attempts: 3, backoff: { type: 'exponential', delay: 30000 } })` limitado a `QUEUE_ENQUEUE_TIMEOUT_MS`; erro de conexão ou limite estourado → rejeita com `EnqueueFailedError` para o chamador compensar (per `phase-03-videos/TD-01`, revisão PB-13; `phase-03-videos/TD-12`, revisões AMB-12 e AMB-14; library-refs `bullmq`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProducer` | Unit: limite de tempo estourado → `EnqueueFailedError` (fila mockada que não resolve) | `src/queue/video-processing.producer.spec.ts` |
| `VideoProcessingProducer` | Integration: Redis real, `prefix` de teste | `src/queue/video-processing.producer.integration-spec.ts` |
| `QueueModule` | Unit: compilation test | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.1 (Redis e libs), SI-03.2 (config `queue`), SI-03.4 (helper de fila)

**Acceptance criteria:**

- `enqueue(videoId, 1)` cria na fila `video-processing` o job `{videoId}-1` com payload `{ videoId, attempt: 1 }`, `attempts: 3` e backoff exponencial de 30000 ms.
- `enqueue(videoId, 2)` depois de `enqueue(videoId, 1)` cria um segundo job `{videoId}-2`, mesmo com o primeiro ainda retido.
- Com o Redis fora do ar, `enqueue` rejeita com `EnqueueFailedError` em até `QUEUE_ENQUEUE_TIMEOUT_MS`, sem ficar pendurado à espera de reconexão.

---

### SI-03.10 — Implementar o canal do usuário e as transições condicionais do vídeo

**Description:** Centraliza a leitura e as transições de `processing_status` num serviço compartilhado por API e worker, com cada transição da máquina de estados como um único update condicional.

**Technical actions:**

1. Adicionar `ChannelsService.findByUserId(userId)` — o vídeo pertence ao canal do usuário autenticado (relação 1:1); a busca do canal fica no `ChannelsModule` (per `phase-03-videos/TD-02`, revisão AMB-3).
2. Criar `src/videos/video-state.module.ts` (`TypeOrmModule.forFeature([Video])`, exporta o serviço) e `src/videos/video-state.service.ts` com as leituras `findById(id)` e `findOwnedBySlug(channelId, slug)` e o insert `createDraft(...)` (per `phase-03-videos/TD-06`).
3. Adicionar ao `VideoStateService` as transições da tabela de `### Data Model → Video`, cada uma num único `UPDATE … WHERE … RETURNING`: `startProcessingFromDraft(id, sizeBytes)` (1) e `startReprocessing(id)` (5), que devolvem o novo `processing_attempt` ou `null` quando 0 linhas; `rejectDraft(id, code, sizeBytes)` (2); `compensateEnqueueFailure(id)` (4, `WHERE processing_status = 'processing'`, sem reverter `processing_attempt`); `markReady(id, attempt, metadata, keys)` (3) e `markFailed(id, attempt, code)` (4), condicionados a `processing_status = 'processing' AND processing_attempt = attempt` — os três últimos devolvem `boolean` (per `phase-03-videos/TD-11`, revisões IC-2 e IC-3; `phase-03-videos/TD-02`, revisão AMB-11; `phase-03-videos/TD-12`, revisões AMB-12, AMB-13 e AMB-14; `phase-03-videos/TD-01`, revisão IC-4; `phase-03-videos/TD-15`, revisão AMB-14).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `ChannelsService.findByUserId` | Integration: canal do usuário; usuário sem canal → `null` | `src/channels/channels.service.integration-spec.ts` |
| `VideoStateService` | Integration: cada transição só a partir do estado de origem; corrida entre duas chamadas | `src/videos/video-state.service.integration-spec.ts` |

**Dependencies:** SI-03.5 (entidade)

**Acceptance criteria:**

- `startProcessingFromDraft` sobre um vídeo `draft` com `processing_attempt = 0` o deixa em `processing` com `processing_attempt = 1`, `size_bytes` gravado e `processing_error_code` nulo; sobre um vídeo fora de `draft` devolve `null` e não altera a linha.
- Duas chamadas concorrentes de `startProcessingFromDraft` para o mesmo vídeo: exatamente uma devolve o novo `processing_attempt` e a outra devolve `null`.
- `startReprocessing` só altera um vídeo `failed` com `PROCESSING_ERROR`: leva a `processing`, limpa `processing_error_code` e incrementa `processing_attempt`; `failed` com `INVALID_CONTENT` fica intocado.
- `compensateEnqueueFailure` leva um vídeo `processing` a `failed` + `PROCESSING_ERROR` mantendo `processing_attempt`.
- `markReady` e `markFailed` com um `attempt` diferente do `processing_attempt` da linha devolvem `false` e não alteram nada.
- `findOwnedBySlug` com o canal de outro usuário devolve `null`.

---

### SI-03.11 — Criar gerador de slug e detector de assinatura de container

**Description:** Entrega as duas funções puras do upload: o slug público não enumerável e a checagem de assinatura dos primeiros 4 KB usada no complete.

**Technical actions:**

1. Criar `src/videos/video-slug.util.ts` — `generateVideoSlug()` devolve 11 caracteres base64url aleatórios gerados por `crypto` (per `phase-03-videos/TD-08`).
2. Criar `src/videos/container-signature.util.ts` — `detectContainer(head: Buffer)`: EBML `1A 45 DF A3` no offset 0 → Matroska/WebM; caixa `ftyp` no offset 4 → ISO-BMFF; caixa `moov`, `mdat`, `wide`, `free` ou `skip` no offset 4 → QuickTime legado; qualquer outra coisa (inclusive buffer menor que 8 bytes) → `null` (per `phase-03-videos/TD-13`, revisões P-4 e da relação assinatura × MIME).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateVideoSlug` | Unit: tamanho 11, alfabeto base64url, valores distintos | `src/videos/video-slug.util.spec.ts` |
| `detectContainer` | Unit: fixtures + buffers sintéticos por regra | `src/videos/container-signature.util.spec.ts` |

**Dependencies:** SI-03.4 (fixtures)

**Acceptance criteria:**

- `generateVideoSlug()` sempre devolve uma string de 11 caracteres em `[A-Za-z0-9_-]`, e 10 000 chamadas não repetem valor.
- `detectContainer` reconhece `h264-aac.mp4` e `audio-only.m4a` como ISO-BMFF e `vp9-opus.webm` como Matroska/WebM.
- `detectContainer` reconhece como QuickTime legado buffers com `moov`, `mdat`, `wide`, `free` ou `skip` no offset 4.
- `detectContainer` devolve `null` para `not-video.pdf`, `image.jpg` e para um buffer vazio.

---

### SI-03.12 — Endpoint POST /videos (initiate)

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-initiate.plan.md`
**Authorization:** Authenticated (cria no próprio canal)

**Description:** Pré-cadastra o vídeo como rascunho e abre a sessão multipart no storage, criando o `VideosModule`, o `VideosController` e o `VideoResponse` usados por todas as rotas de vídeo.

**Technical actions:**

1. Criar `src/videos/dto/create-video.dto.ts` com as regras de `### API Contracts → Validation Rules — Upload session` para `title`, `fileName`, `contentType` e `sizeBytes`; extensão e tipo validados cada um só contra a própria allowlist (per `phase-03-videos/TD-02`, revisões AMB-3 e AMB-5; `phase-03-videos/TD-13`, revisões PB-10 e IC-7; `phase-02-auth/TD-06`). A extensão é comparada sem distinção de maiúsculas/minúsculas (per `phase-03-videos/TD-13`, revisão PB-16).
2. Criar `src/videos/dto/video-response.dto.ts` e o mapeador `toVideoResponse(video)` com os campos de `### API Contracts → VideoResponse`: `processingErrorCode` só em `failed`, metadados só em `ready` (com `audioCodec` / `bitRate` podendo ser `null`), campos fora do estado **omitidos**, `decimal`/`bigint` convertidos para `number` (per `phase-03-videos/TD-11`, revisões AMB-9, PB-2 e P-8).
3. Criar `VideosService.initiate(userId, dto)` em `src/videos/videos.service.ts`: canal via `findByUserId`; `id` gerado antes do insert; `original_key = videos/{id}/original`; `createMultipartUpload(original_key, contentType)` (`StorageUnavailableError` → `StorageUnavailableException`, nenhuma linha criada); `createDraft` com `slug` de `generateVideoSlug()`, `upload_id`, `declared_size_bytes`, `size_bytes` nulo; colisão na unique de `slug` → novo slug e novo insert com o **mesmo** `id`; resposta `{ video, upload: { partSizeBytes: 67108864, totalParts } }` (per `phase-03-videos/TD-02`, revisões AMB-3, PB-2, PB-4, PB-5, P-3; `phase-03-videos/TD-03`, revisão; `phase-03-videos/TD-08`).
4. Criar `src/videos/videos.controller.ts` — `@Controller('videos')` com `@Throttle` de 120 requisições por 60 s na classe, e a rota `POST /videos` (`@HttpCode(201)`, `@CurrentUser()`) com `@ApiOperation` / `@ApiResponse` (201, 400, 401, 503 com `ApiErrorEnvelope`) (per `phase-03-videos/TD-02`, revisões PB-1 e P-2; `openapi-docs-nestjs/TD-01`, revisão).
5. Criar `src/videos/videos.module.ts` (importa `VideoStateModule`, `ChannelsModule`, `StorageModule`, `QueueModule`) e registrá-lo no `AppModule`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.initiate` | Unit: colisão de slug reaproveita o `id`; falha de storage → 503 sem insert; cálculo de `totalParts` | `src/videos/videos.service.spec.ts` |
| `VideosService.initiate` | Integration: linha `draft` persistida com o multipart aberto no MinIO | `src/videos/videos.service.integration-spec.ts` |
| `toVideoResponse` | Unit: omissão por estado e `null` de `audioCodec`/`bitRate` em `ready` | `src/videos/dto/video-response.dto.spec.ts` |
| `VideosModule` | Unit: compilation test | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.6 (exceções), SI-03.8 (`StorageModule`), SI-03.9 (`QueueModule`), SI-03.10 (`VideoStateService`, `findByUserId`), SI-03.11 (slug)

**Acceptance criteria:**

- `POST /videos` com `{ title: "Meu vídeo", fileName: "a.mp4", contentType: "video/mp4", sizeBytes: 134217729 }` retorna `201` com `video.processingStatus: "draft"`, `video.slug` de 11 caracteres, `upload: { partSizeBytes: 67108864, totalParts: 3 }` e sem `uploadId` em nenhum ponto do corpo.
- `POST /videos` com `sizeBytes: 10737418241` ou `sizeBytes: 0` retorna `400` com `error: "VALIDATION_ERROR"`; com `sizeBytes: 10737418240` retorna `201`.
- `POST /videos` com `contentType: "video/x-m4v"`, `fileName: "a.m4v"` ou `title` de 101 caracteres retorna `400` com `error: "VALIDATION_ERROR"`.
- `POST /videos` com `fileName: "a.mov"` e `contentType: "video/mp4"` retorna `201` (extensão e tipo não precisam corresponder).
- Depois do `201`, o vídeo existe com `processing_status = draft`, `declared_size_bytes` igual ao declarado, `size_bytes` nulo, `original_key = videos/{id}/original` e `upload_id` de um multipart aberto no bucket.
- `POST /videos` com o storage inalcançável retorna `503` com `error: "STORAGE_UNAVAILABLE"` e nenhum vídeo é criado.
- `POST /videos` sem token retorna `401`.
- A 121ª requisição às rotas `/videos` dentro de 60 s retorna `429`; 11 requisições seguidas não recebem `429`.

---

### SI-03.13 — Endpoint GET /videos/:slug (status do dono)

**Route:** GET /videos/:slug
**Test Specs:** see `nestjs-project/specs/videos-status.plan.md`
**Authorization:** Owner (outro canal ou inexistente → 404)

**Description:** Dá ao dono a leitura do status e dos metadados do vídeo e cria a busca por posse reutilizada por todas as rotas `/videos/:slug`.

**Technical actions:**

1. Adicionar `VideosService.getOwned(userId, slug)` — canal do usuário → `findOwnedBySlug`; ausente ou de outro canal → `VideoNotFoundException` (mesma resposta nos dois casos) (per `phase-03-videos/TD-10`, revisões AMB-2 e PB-3; `phase-03-videos/TD-11`, revisão AMB-9).
2. Adicionar `GET /videos/:slug` ao `VideosController`, respondendo `toVideoResponse`, com `@ApiOperation` / `@ApiResponse` (200, 401, 404) (per `phase-03-videos/TD-11`, revisões AMB-9 e PB-2; `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getOwned` | Unit: vídeo ausente e vídeo de outro canal → `VideoNotFoundException` | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.12 (`VideosController`, `VideoResponse`)

**Acceptance criteria:**

- `GET /videos/:slug` do dono de um vídeo `draft` retorna `200` com `id`, `slug`, `title`, `processingStatus: "draft"`, `createdAt`, `updatedAt` e sem `processingErrorCode` nem metadados.
- `GET /videos/:slug` de um vídeo `ready` sem áudio retorna os metadados com `audioCodec: null`.
- `GET /videos/:slug` de um vídeo `failed` retorna `processingErrorCode` e nenhum metadado.
- `GET /videos/:slug` com o slug de um vídeo de outro canal retorna `404` com `error: "VIDEO_NOT_FOUND"`, corpo idêntico ao de um slug inexistente.

---

### SI-03.14 — Endpoint GET /videos/:slug/upload/parts

**Route:** GET /videos/:slug/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts.plan.md`
**Authorization:** Owner (só em `draft`)

**Description:** Permite retomar o upload a partir da verdade do storage e cria a resolução de `NoSuchUpload` (regra IC-6) compartilhada pelas rotas da sessão de upload.

**Technical actions:**

1. Adicionar `VideosService.assertInUpload(video)` — fora de `draft` → `VideoNotInUploadException` (per `phase-03-videos/TD-02`, revisão AMB-11).
2. Adicionar `VideosService.resolveMissingUpload(video)` — relê o vídeo (`findById`); fora de `draft` → `VideoNotInUploadException`; ainda em `draft` → `headObject(original_key)`: objeto **ausente** → `UploadExpiredException` (vídeo continua `draft`); objeto **presente** → resultado "consumido por complete concorrente", que a listagem e as URLs de partes convertem em `VideoNotInUploadException` e o complete usa para retomar (SI-03.16); erro do `HeadObject` → `StorageUnavailableException` (per `phase-03-videos/TD-02`, revisões IC-5, IC-6 e IC-8).
3. Adicionar `VideosService.listUploadedParts(userId, slug)` — `getOwned` → `assertInUpload` → `listParts(original_key, upload_id)` com todas as páginas; `MultipartUploadNotFoundError` → `resolveMissingUpload`; `StorageUnavailableError` → `StorageUnavailableException` (per `phase-03-videos/TD-02`, revisões AMB-10, PB-2, P-3).
4. Criar o DTO de resposta `{ parts: [{ partNumber, etag, sizeBytes }] }` e a rota no `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409, 410, 503) (per `phase-03-videos/TD-02`, revisão PB-2; `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.resolveMissingUpload` / `listUploadedParts` | Unit: cada ramo da regra IC-6 e o mapeamento de erros de storage | `src/videos/videos.service.spec.ts` |
| `VideosService.listUploadedParts` | Integration: MinIO real — partes enviadas, upload abortado, upload já consumido | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.12 (vídeo `draft` com `upload_id`), SI-03.13 (`getOwned`)

**Acceptance criteria:**

- Depois de enviar as partes 1 e 2 direto ao storage, `GET /videos/:slug/upload/parts` retorna `200` com `parts` contendo `partNumber`, `etag` e `sizeBytes` das duas.
- `GET /videos/:slug/upload/parts` de um vídeo em `processing`, `ready` ou `failed` retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.
- Com o multipart abortado e o vídeo em `draft`, `GET /videos/:slug/upload/parts` retorna `410` com `error: "UPLOAD_EXPIRED"` e o vídeo continua `draft`.
- Com o multipart já concluído (objeto original presente) e o vídeo ainda em `draft`, `GET /videos/:slug/upload/parts` retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.
- Com o storage inalcançável, `GET /videos/:slug/upload/parts` retorna `503` com `error: "STORAGE_UNAVAILABLE"` e o vídeo continua `draft`.

---

### SI-03.15 — Endpoint POST /videos/:slug/upload/part-urls

**Route:** POST /videos/:slug/upload/part-urls
**Test Specs:** see `nestjs-project/specs/videos-upload-part-urls.plan.md`
**Authorization:** Owner (só em `draft`)

**Description:** Emite as URLs pré-assinadas públicas das partes pedidas, conferindo antes no storage que o upload ainda está vivo.

**Technical actions:**

1. Criar `src/videos/dto/request-part-urls.dto.ts` — `partNumbers`: 1 a 100 inteiros ≥ 1, sem repetidos (per `phase-03-videos/TD-02`, revisão PB-2).
2. Adicionar `VideosService.getPartUrls(userId, slug, partNumbers)` — `getOwned` → `assertInUpload` → algum número acima de `totalParts` (`ceil(declared_size_bytes / 67108864)`) → `BadRequestException` (respondido como `400` `VALIDATION_ERROR` pelo filtro existente) → `probeUpload(original_key, upload_id)` (`MultipartUploadNotFoundError` → `resolveMissingUpload`; `StorageUnavailableError` → `StorageUnavailableException`) → `presignUploadParts` com o presigner **público** (per `phase-03-videos/TD-02`, revisões PB-2, PB-6, PB-7, IC-6; `phase-03-videos/TD-04`, revisão AMB-8).
3. Criar o DTO de resposta `{ parts: [{ partNumber, url }], expiresAt }` e a rota no `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 400, 401, 404, 409, 410, 503) (per `phase-03-videos/TD-02`, revisão PB-2; `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getPartUrls` | Unit: limite de `totalParts`, ordem das checagens, `NoSuchUpload` delegado à regra IC-6 | `src/videos/videos.service.spec.ts` |
| `VideosService.getPartUrls` | Integration: MinIO real — URL emitida aceita o `PUT` da parte pelo helper de `Host` preservado | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.14 (`assertInUpload`, `resolveMissingUpload`)

**Acceptance criteria:**

- `POST /videos/:slug/upload/part-urls` com `{ partNumbers: [1, 2] }` retorna `200` com duas URLs e `expiresAt` a `UPLOAD_PART_URL_TTL_SECONDS` do momento da requisição.
- Um `PUT` dos bytes da parte numa URL retornada grava a parte no storage, sem passar pela API, e ela aparece em `GET /videos/:slug/upload/parts`.
- `POST /videos/:slug/upload/part-urls` com 101 itens, com números repetidos, com `0` ou com um número acima de `totalParts` retorna `400` com `error: "VALIDATION_ERROR"`.
- Com o multipart abortado e o vídeo em `draft`, `POST /videos/:slug/upload/part-urls` retorna `410` com `error: "UPLOAD_EXPIRED"`, sem emitir URLs.
- `POST /videos/:slug/upload/part-urls` de um vídeo fora de `draft` retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.

---

### SI-03.16 — Implementar a fase de storage do complete (multipart, retomada, tamanho e assinatura)

**Description:** Implementa a primeira metade do complete na ordem fixa do TD-02 — montar o objeto (ou retomar), conferir o tamanho e a assinatura — devolvendo um veredito sem tocar no estado do vídeo.

**Technical actions:**

1. Criar `VideosService.runCompleteStoragePhase(video, parts)` com o caminho normal: `completeMultipartUpload(original_key, upload_id, parts)`; `InvalidMultipartPartsError` → `InvalidUploadPartsException` (vídeo continua `draft`); `StorageUnavailableError` → `StorageUnavailableException` (per `phase-03-videos/TD-02`, revisões AMB-10, AMB-11, P-3).
2. Tratar `MultipartUploadNotFoundError` com `resolveMissingUpload`: fora de `draft` → `409`; objeto ausente → `410`; objeto **presente** → caminho retomado, que segue para o passo 3 **ignorando** o `parts[]` (per `phase-03-videos/TD-02`, revisões IC-6 e IC-8).
3. Conferir o tamanho com `headObject(original_key)`: real > `10737418240` ou ≠ `declared_size_bytes` → veredito de rejeição `INVALID_SIZE` com o tamanho real (per `phase-03-videos/TD-02`, revisão IC-3; `phase-03-videos/TD-11`, revisão IC-3).
4. Conferir a assinatura com `readRange(original_key, 0, 4095)` + `detectContainer`: `null` → veredito de rejeição `INVALID_CONTENT`; senão → veredito de aceite com o tamanho real (per `phase-03-videos/TD-13`, revisões P-4 e da relação assinatura × MIME).
5. Mapear `StorageObjectNotFoundError` no passo 3 ou 4 (o objeto sumiu por causa de um complete concorrente que rejeitou e apagou) para uma releitura do vídeo: fora de `draft` → `VideoNotInUploadException`; ainda em `draft` → `UploadExpiredException`. Qualquer outro erro de storage nesses passos → `StorageUnavailableException`, estado inalterado (nota não bloqueante da validação, iteração 21 item b; per `phase-03-videos/TD-02`, revisões IC-6 e P-3).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.runCompleteStoragePhase` | Unit: cada veredito e cada mapeamento de erro (storage mockado) | `src/videos/videos.service.spec.ts` |
| `VideosService.runCompleteStoragePhase` | Integration: MinIO real com fixtures montadas por multipart | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.11 (`detectContainer`), SI-03.14 (`resolveMissingUpload`)

**Acceptance criteria:**

- Com as partes de `h264-aac.mp4` enviadas e o `sizeBytes` declarado igual ao arquivo, a fase de storage devolve aceite com o tamanho real e o objeto montado em `original_key`.
- Com o mesmo arquivo e `sizeBytes` declarado diferente do real, devolve rejeição `INVALID_SIZE`.
- Com as partes de `not-video.pdf`, devolve rejeição `INVALID_CONTENT`.
- Com o multipart já concluído fora da chamada e o vídeo em `draft`, devolve o mesmo veredito do caminho normal, mesmo com um `parts[]` que não corresponde às partes reais.
- Com um `etag` errado no `parts[]`, falha com `InvalidUploadPartsException` e o vídeo continua `draft`.
- Com o storage inalcançável em qualquer passo, falha com `StorageUnavailableException` e a linha do vídeo não muda.

---

### SI-03.17 — Endpoint POST /videos/:slug/upload/complete

**Route:** POST /videos/:slug/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Owner (só em `draft`)

**Description:** Fecha o upload: aplica a transição da máquina de estados conforme o veredito do storage, rejeita com a ordem fixada no TD-02 e enfileira o processamento com compensação se a fila falhar.

**Technical actions:**

1. Criar `src/videos/dto/complete-upload.dto.ts` — `parts`: array obrigatório com ≥ 1 item de `{ partNumber: integer 1–10000, etag: string não vazia }`, validado também quando o caminho retomado o ignora (per `phase-03-videos/TD-02`, revisões PB-2 e do `parts[]` no complete retomado).
2. Criar `VideosService.complete(userId, slug, dto)`: `getOwned` → `assertInUpload` → `runCompleteStoragePhase`. Na **rejeição**, ordem fixa: `rejectDraft(id, code, sizeBytes)` (0 linhas → `VideoNotInUploadException`) → `deleteObject(original_key)` **best-effort** (falha só vai para o log, com o id do vídeo e a chave, e a resposta não muda) → `InvalidSizeException` / `InvalidContentException` (per `phase-03-videos/TD-02`, revisão da ordem da rejeição; nota não bloqueante da validação, iteração 21 item a; `phase-03-videos/TD-11`, revisão IC-3).
3. No **aceite**: `startProcessingFromDraft(id, sizeBytes)` (`null` → `VideoNotInUploadException`) → `enqueue(id, n)`; `EnqueueFailedError` → `compensateEnqueueFailure(id)` e `QueueUnavailableException` (objeto preservado, recuperação pelo reprocess); sucesso → `toVideoResponse` do vídeo relido (per `phase-03-videos/TD-02`, revisão AMB-11; `phase-03-videos/TD-01`, revisões IC-4 e PB-13; `phase-03-videos/TD-12`, revisão AMB-14).
4. Adicionar a rota ao `VideosController` com `@HttpCode(202)` e `@ApiOperation` / `@ApiResponse` (202, 400, 401, 404, 409, 410, 422, 503) (per `phase-03-videos/TD-02`, revisões PB-1 e PB-2; `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.complete` | Unit: update antes do delete; falha do delete mantém o 422; perdedor do update → 409; falha de enqueue → compensação + 503 | `src/videos/videos.service.spec.ts` |
| `VideosService.complete` | Integration: Postgres + MinIO + Redis reais — job `{videoId}-1` na fila; dois completes concorrentes | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.9 (produtor), SI-03.10 (transições), SI-03.16 (fase de storage)

**Acceptance criteria:**

- `POST /videos/:slug/upload/complete` com as partes de um vídeo válido retorna `202` com `processingStatus: "processing"`, e a fila `video-processing` passa a ter o job `{videoId}-1` com `{ videoId, attempt: 1 }`.
- Com conteúdo fora da allowlist, retorna `422` com `error: "INVALID_CONTENT"`; o vídeo fica `failed` com `processing_error_code = INVALID_CONTENT`, o objeto original é removido e nenhum job é enfileirado.
- Com tamanho real diferente do declarado, retorna `422` com `error: "INVALID_SIZE"` e o vídeo fica `failed` com `INVALID_SIZE`.
- Se o `DeleteObject` da rejeição falhar, a resposta continua `422` com o código da rejeição e o vídeo continua `failed`.
- Dois completes concorrentes do mesmo vídeo: um retorna `202` e o outro `409` com `error: "VIDEO_NOT_IN_UPLOAD"`; existe um único job para o vídeo.
- Repetir o complete depois de um `202` retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.
- Com o Redis fora do ar, retorna `503` com `error: "QUEUE_UNAVAILABLE"` em até `QUEUE_ENQUEUE_TIMEOUT_MS` mais a latência do storage; o vídeo fica `failed` com `PROCESSING_ERROR` e o objeto original continua no storage.
- `POST /videos/:slug/upload/complete` com `parts: []` retorna `400` com `error: "VALIDATION_ERROR"`.

---

### SI-03.18 — Endpoint POST /videos/:slug/reprocess

**Route:** POST /videos/:slug/reprocess
**Test Specs:** see `nestjs-project/specs/videos-reprocess.plan.md`
**Authorization:** Owner (só `failed` + `PROCESSING_ERROR`)

**Description:** Reenfileira um vídeo que falhou por erro transitório, com um `jobId` novo por tentativa e compensação se a fila falhar.

**Technical actions:**

1. Criar `VideosService.reprocess(userId, slug)`: `getOwned` → `startReprocessing(id)` (`null` → `VideoNotReprocessableException`, inclusive para o perdedor de uma chamada concorrente) → `enqueue(id, n)`; `EnqueueFailedError` → `compensateEnqueueFailure(id)` (vídeo volta a `failed` + `PROCESSING_ERROR`, `processing_attempt` não revertido) e `QueueUnavailableException`; sucesso → `toVideoResponse` do vídeo relido (per `phase-03-videos/TD-12`, revisões AMB-12, AMB-13, AMB-14 e PB-13; `phase-03-videos/TD-11`, revisão IC-2).
2. Adicionar a rota ao `VideosController` com `@HttpCode(202)` e `@ApiOperation` / `@ApiResponse` (202, 401, 404, 409, 503) (per `phase-03-videos/TD-12`, revisão PB-1/PB-2/PB-3; `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.reprocess` | Unit: inelegível → 409; falha de enqueue → compensação + 503 | `src/videos/videos.service.spec.ts` |
| `VideosService.reprocess` | Integration: Postgres + Redis reais — job `{videoId}-{n}` com o contador incrementado | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.9 (produtor), SI-03.10 (transições), SI-03.13 (`getOwned`)

**Acceptance criteria:**

- `POST /videos/:slug/reprocess` de um vídeo `failed` com `PROCESSING_ERROR` e `processing_attempt = 1` retorna `202` com `processingStatus: "processing"` e sem `processingErrorCode`; a fila passa a ter o job `{videoId}-2`.
- `POST /videos/:slug/reprocess` de um vídeo `draft`, `processing`, `ready`, ou `failed` com `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT` ou `NO_VIDEO_STREAM` retorna `409` com `error: "VIDEO_NOT_REPROCESSABLE"` e não altera o vídeo.
- Duas chamadas concorrentes de reprocess do mesmo vídeo: uma retorna `202` e a outra `409` com `error: "VIDEO_NOT_REPROCESSABLE"`.
- Com o Redis fora do ar, retorna `503` com `error: "QUEUE_UNAVAILABLE"`; o vídeo volta a `failed` com `PROCESSING_ERROR` e um novo reprocess posterior enfileira `{videoId}-{n + 2}` (a chamada que falhou já consumiu `n + 1`, porque a compensação nunca reverte `processing_attempt` — ver `### Data Model → Video`).
- `POST /videos/:slug/reprocess` de um vídeo de outro canal retorna `404` com `error: "VIDEO_NOT_FOUND"`.

---

### SI-03.19 — Endpoint GET /videos/:slug/playback (URL de streaming)

**Route:** GET /videos/:slug/playback
**Test Specs:** see `nestjs-project/specs/videos-playback.plan.md`
**Authorization:** Owner (só em `ready`)

**Description:** Entrega ao dono uma URL pré-assinada curta do `playback.mp4` normalizado, servida pelo storage com suporte a `Range` para streaming sem download completo.

**Technical actions:**

1. Adicionar `VideosService.getPlaybackUrl(userId, slug)` — `getOwned` → fora de `ready` → `VideoNotReadyException` → `presignDelivery(playback_key)` com o presigner **público** e `expiresIn` = `DELIVERY_URL_TTL_SECONDS` (per `phase-03-videos/TD-10`, revisões AMB-2, da validade e PB-1/PB-2; `phase-03-videos/TD-09`; `phase-03-videos/TD-03`, revisão).
2. Criar o DTO de resposta `{ url, expiresAt }` (reusado pelo download) e a rota no `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409), documentando na descrição da operação a regra "403 por expiração → pedir nova URL" (per `phase-03-videos/TD-10` e revisão da validade; `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getPlaybackUrl` | Unit: estado fora de `ready` → `VideoNotReadyException`; chave lida de `playback_key` | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.8 (`presignDelivery`), SI-03.13 (`getOwned`)

**Acceptance criteria:**

- `GET /videos/:slug/playback` de um vídeo `ready` retorna `200` com `url` e `expiresAt` a `DELIVERY_URL_TTL_SECONDS` do momento da requisição.
- Um `GET` com `Range: bytes=0-1023` na `url` retornada devolve `206 Partial Content` com `Content-Type: video/mp4`.
- `GET /videos/:slug/playback` de um vídeo do dono em `draft`, `processing` ou `failed` retorna `409` com `error: "VIDEO_NOT_READY"`.
- `GET /videos/:slug/playback` de um vídeo de outro canal retorna `404` com `error: "VIDEO_NOT_FOUND"`.

---

### SI-03.20 — Endpoint GET /videos/:slug/download (URL de download)

**Route:** GET /videos/:slug/download
**Test Specs:** see `nestjs-project/specs/videos-download.plan.md`
**Authorization:** Owner (só em `ready`)

**Description:** Entrega ao dono uma URL pré-assinada que baixa o `playback.mp4` como anexo nomeado pelo slug; o original não é servido nesta fase.

**Technical actions:**

1. Adicionar `VideosService.getDownloadUrl(userId, slug)` — `getOwned` → fora de `ready` → `VideoNotReadyException` → `presignDelivery(playback_key, { downloadFileName: \`${slug}.mp4\` })`, que assina com `ResponseContentDisposition: attachment; filename="{slug}.mp4"` (per `phase-03-videos/TD-10`, revisões AMB-2, da validade e PB-1/PB-2; library-refs `@aws-sdk/s3-request-presigner`).
2. Adicionar a rota ao `VideosController` respondendo o DTO `{ url, expiresAt }` de SI-03.19, com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409) (per `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getDownloadUrl` | Unit: estado fora de `ready` → `VideoNotReadyException`; nome do arquivo a partir do slug | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.19 (DTO de entrega)

**Acceptance criteria:**

- `GET /videos/:slug/download` de um vídeo `ready` retorna `200` com `url` e `expiresAt`.
- Um `GET` na `url` retornada devolve o `playback.mp4` com `Content-Disposition: attachment; filename="{slug}.mp4"`.
- `GET /videos/:slug/download` de um vídeo do dono fora de `ready` retorna `409` com `error: "VIDEO_NOT_READY"`.
- `GET /videos/:slug/download` de um vídeo de outro canal retorna `404` com `error: "VIDEO_NOT_FOUND"`.

---

### SI-03.21 — Regenerar openapi.json com os endpoints de vídeo

**Description:** Atualiza o contrato OpenAPI commitado com as oito rotas de vídeo, que é a fonte do contrato Cross-layer para a futura UI.

**Technical actions:**

1. Rodar `npm run openapi:export` no container e commitar o `nestjs-project/openapi.json` atualizado, com as oito rotas `/videos`, o `VideoResponse`, os DTOs de requisição/resposta e as respostas de erro com `ApiErrorEnvelope` (per `openapi-docs-nestjs/TD-02`; `openapi-docs-nestjs/TD-01`, revisão).
2. Conferir que `src/metadata.ts` (plugin do `@nestjs/swagger`) foi regenerado com os novos DTOs, de modo que os schemas reflitam as regras de `class-validator` (per `openapi-docs-nestjs/TD-01`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `exportSpec` | Integration: as rotas `/videos` têm `summary`, exigem o esquema Bearer e referenciam `ApiErrorEnvelope` nas respostas de erro | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.12, SI-03.13, SI-03.14, SI-03.15, SI-03.17, SI-03.18, SI-03.19, SI-03.20 (todas as rotas)

**Acceptance criteria:**

- `nestjs-project/openapi.json` contém as oito operações de `### API Contracts` com os status de sucesso e de erro listados para cada uma.
- O schema do `POST /videos` traz `sizeBytes` com mínimo `1` e máximo `10737418240` e `title` com tamanho máximo `100`.
- Rodar `npm run openapi:export` de novo não altera o arquivo commitado.

---

### SI-03.22 — Criar topologia do worker: entrypoint, WorkerModule, scratch e container

**Description:** Cria o processo separado do worker no mesmo codebase, com container próprio com ffmpeg e volume de scratch dedicado, sem que a API consuma jobs.

**Technical actions:**

1. Criar `src/worker/main.ts` — entrypoint próprio via `NestFactory.createApplicationContext(WorkerModule)` (sem servidor HTTP), com shutdown hooks; e o script `start:worker` no `package.json` (per `phase-03-videos/TD-06`).
2. Criar `src/worker/worker.module.ts` — mesmo `ConfigModule` (namespaces + `envValidationSchema`) e `TypeOrmModule.forRootAsync` de `databaseConfig` do `AppModule`, mais `VideoStateModule`, `StorageModule` e `QueueModule`; o `@Processor` (SI-03.25) é registrado **só** aqui (per `phase-03-videos/TD-06`; library-refs `@nestjs/bullmq`; Inherited Conventions da fase 01).
3. Criar `src/worker/scratch-dir.service.ts` — no boot apaga o conteúdo inteiro de `WORKER_SCRATCH_DIR`; `create(videoId, attempt)` cria `{WORKER_SCRATCH_DIR}/{videoId}-{attempt}/`; `remove(path)` apaga o diretório do job (chamado em `finally`) (per `phase-03-videos/TD-15` e revisão AMB-15).
4. Adicionar ao `nestjs-project/compose.yaml` o serviço do worker com a imagem do `Dockerfile.dev` (que tem ffmpeg) e o comando `start:worker`, **volume nomeado próprio** montado em `/var/lib/streamtube/scratch` (não compartilhado com a API) e `depends_on` `db` (`service_healthy`), `redis` (`service_healthy`) e `storage-init` (`service_completed_successfully`) (per `phase-03-videos/TD-06`, revisão PB-11; `phase-03-videos/TD-15`, revisão PB-8; `minio-local-image-chainguard/TD-01`, `storage-init`).
5. Documentar o serviço do worker em `nestjs-project/CLAUDE.md` (comando de start, logs, volume de scratch) e o adiamento dos Dockerfiles de produção como tarefa separada de backlog (per `phase-03-videos/TD-06`, revisão PB-11).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilation test | `src/worker/worker.module.spec.ts` |
| `ScratchDirService` | Integration: diretório real — limpeza no boot, criação por job, remoção | `src/worker/scratch-dir.service.integration-spec.ts` |

**Dependencies:** SI-03.3 (`storage-init`), SI-03.8 (`StorageModule`), SI-03.9 (`QueueModule`), SI-03.10 (`VideoStateModule`)

**Acceptance criteria:**

- `docker compose up -d` sobe o container do worker, que fica em execução e conectado ao Redis, sem expor porta HTTP.
- `docker compose exec` no container do worker roda `ffprobe -version` com código 0, e `WORKER_SCRATCH_DIR` é um volume que o container `nestjs-api` não monta.
- Arquivos deixados em `WORKER_SCRATCH_DIR` antes do boot do worker não existem mais depois do boot.
- `create(videoId, 2)` e `create(videoId, 3)` criam diretórios distintos `{videoId}-2/` e `{videoId}-3/`; `remove` apaga só o diretório indicado.
- Um job adicionado à fila `video-processing` com só o `nestjs-api` em execução (worker parado) continua na fila, sem ser consumido pela API.

---

### SI-03.23 — Implementar ffprobe e a análise do probe (aceitação, seleção de streams e metadados)

**Description:** Lê os metadados do vídeo pela URL interna com suporte a `Range`, sem baixar o arquivo, e decide aceite ou rejeição permanente com a mesma regra que escolhe os streams.

**Technical actions:**

1. Criar `src/worker/media/ffprobe.ts` — `probe(url)` via `execFile` **assíncrono** de `ffprobe` com saída JSON de `format` + `streams`; entrada é a URL HTTP (nunca `pipe:0`); saída ≠ 0 ou JSON inválido → `FfprobeFailedError` (per `phase-03-videos/TD-07` e revisão AMB-8; `phase-03-videos/TD-15`, revisão AMB-15).
2. Criar `src/worker/media/probe-analysis.ts` — `analyzeProbe(json)` puro: `format_name` fora de {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`} → rejeição `UNSUPPORTED_FORMAT`; nenhum stream de vídeo com `disposition.attached_pic = 0` ou `format.duration` ≤ 0 → rejeição `NO_VIDEO_STREAM`; senão aceite com `idxVideo` = `index` absoluto do primeiro vídeo com `attached_pic = 0` e `idxAudio` = `index` do primeiro áudio (ou `null`) (per `phase-03-videos/TD-13`, Recommendation e revisão IC-10; `phase-03-videos/TD-07`, revisão IC-9; `phase-03-videos/TD-11`, revisão IC-10).
3. No aceite, montar os metadados de `### Data Model → Video`: `duration_seconds` de `format.duration`, `width` / `height` / `video_codec` do stream `idxVideo`, `audio_codec` do stream `idxAudio` ou `null`, `container_format` = `format_name` literal, `bit_rate` ou `null` (per `phase-03-videos/TD-11`, revisões AMB-4, P-6, P-8). _Origem de `bit_rate` no JSON do ffprobe (`format.bit_rate` × `bit_rate` do stream de vídeo): **pendência PB-17**._

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `analyzeProbe` | Unit: JSONs de ffprobe — capa antes da faixa real, só capa, sem áudio, duração 0, `format_name` fora da allowlist | `src/worker/media/probe-analysis.spec.ts` |
| `probe` + `analyzeProbe` | Integration: ffprobe real sobre as fixtures servidas pelo MinIO via URL interna | `src/worker/media/ffprobe.integration-spec.ts` |

**Dependencies:** SI-03.4 (fixtures), SI-03.8 (`presignInternalRead`)

**Acceptance criteria:**

- `h264-aac.mp4` é aceito com `container_format = "mov,mp4,m4a,3gp,3g2,mj2"`, `video_codec = "h264"`, `audio_codec = "aac"`, 320×180 e duração de 2 s (±0,1 s).
- `vp9-opus.webm` é aceito com `container_format = "matroska,webm"`, `video_codec = "vp9"` e `audio_codec = "opus"`.
- `audio-only.m4a` e `cover-art-only.m4a` são rejeitados com `NO_VIDEO_STREAM`.
- `image.jpg` é rejeitado com `UNSUPPORTED_FORMAT` (a armadilha "parece vídeo" coberta nesta camada, nota não bloqueante da validação, iteração 19 item 5).
- `truncated.mp4` faz `probe` falhar com `FfprobeFailedError`.
- Num JSON com a capa (`attached_pic = 1`) no `index` 0 e a faixa real no `index` 1, `idxVideo` é `1` e os metadados vêm do stream 1.

---

### SI-03.24 — Implementar ffmpeg do worker (thumbnail e playback.mp4)

**Description:** Gera o thumbnail e o `playback.mp4` normalizado no diretório de scratch do job, mapeando exatamente os streams escolhidos pelo probe.

**Technical actions:**

1. Criar `src/worker/media/ffmpeg-args.ts` — construtores puros de argumentos: thumbnail com `-ss` **antes** de `-i` em 10% da duração (ou no primeiro frame quando a duração é < 1 s), `-map 0:{idxVideo}`, um frame, JPEG com largura máxima de 1280 px mantendo a proporção e sem upscale; playback com `-map 0:{idxVideo}` e, **só se houver áudio**, `-map 0:{idxAudio}`, sempre com `-movflags +faststart` (per `phase-03-videos/TD-07`, revisões do thumbnail e IC-9; `phase-03-videos/TD-09`, revisão IC-9).
2. Decidir remux × transcode nos construtores: vídeo `h264` e áudio ausente ou `aac` → remux (`-c copy`); senão transcode com `libx264 -preset veryfast -crf 23` e AAC 128 kbps; vídeo sem áudio continua sem áudio (per `phase-03-videos/TD-09`, Recommendation e revisão do transcode).
3. Criar `src/worker/media/ffmpeg.ts` — `extractThumbnail(url, analysis, outPath)` e `buildPlayback(url, analysis, outPath)` via `execFile` **assíncrono** de `ffmpeg`, entrada pela URL interna, saída no diretório de scratch do job; saída ≠ 0 → erro transitório (per `phase-03-videos/TD-07`; `phase-03-videos/TD-15`, revisão AMB-15).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `ffmpeg-args` | Unit: remux × transcode, mapeamento por índice, sem áudio, posição do frame (< 1 s e ≥ 1 s), filtro de largura | `src/worker/media/ffmpeg-args.spec.ts` |
| `extractThumbnail` / `buildPlayback` | Integration: ffmpeg real sobre as fixtures via URL interna | `src/worker/media/ffmpeg.integration-spec.ts` |

**Dependencies:** SI-03.23 (análise do probe)

**Acceptance criteria:**

- `buildPlayback` sobre `h264-aac.mp4` (sem faststart) produz um MP4 H.264/AAC com o átomo `moov` antes de `mdat`, por remux (codecs e bit rate do vídeo inalterados).
- `buildPlayback` sobre `vp9-opus.webm` produz um MP4 H.264/AAC com `moov` antes de `mdat` e duração de 2 s (±0,1 s).
- `buildPlayback` de uma entrada sem áudio produz um MP4 sem stream de áudio.
- `extractThumbnail` sobre `h264-aac.mp4` produz um JPEG decodificável de 320 px de largura (sem upscale).
- Para uma entrada com capa no `index` 0, o `playback.mp4` e o thumbnail vêm do stream de vídeo real, não da capa.

---

### SI-03.25 — Implementar VideoProcessor (consumo do job, saídas e transições finais)

**Description:** Consome o job `process`, protege contra jobs fantasmas, processa o vídeo no scratch do job, sobe as saídas e aplica a transição final condicionada à tentativa, separando falhas permanentes de transitórias.

**Technical actions:**

1. Criar `src/worker/video.processor.ts` — `@Processor('video-processing')` com `lockDuration` padrão e `maxStalledCount: 1` explícitos, registrado no `WorkerModule`; `@OnWorkerEvent('stalled')` registra em log. Em `process(job)`, **guarda de início**: relê o vídeo; fora de `processing` ou `processing_attempt ≠ job.data.attempt` → log e retorno com sucesso, sem criar scratch nem tocar no storage. Depois cria o diretório `{videoId}-{attempt}/` e o remove em `finally` (per `phase-03-videos/TD-15`, revisões AMB-14 e AMB-15; `phase-03-videos/TD-06`).
2. Encadear a entrada: `headObject(original_key)` (falha → erro transitório) → `presignInternalRead(original_key)` → `probe`. Se o `probe` falhar, refazer o `headObject`: se funcionar → rejeição permanente `UNSUPPORTED_FORMAT`; se falhar → erro transitório (per `phase-03-videos/TD-13`, revisão PB-14; nota não bloqueante da validação, iteração 17 item 2; `phase-03-videos/TD-07`, revisão PB-12).
3. Na rejeição permanente (`UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM` de `analyzeProbe` ou do passo 2): `markFailed(id, attempt, code)`; só se aplicou, `deleteObject(original_key)` best-effort com log; encerrar com `UnrecoverableError` (sem retry). `markFailed` com 0 linhas → log e encerramento sem erro (per `phase-03-videos/TD-13`, Recommendation; `phase-03-videos/TD-12`; `phase-03-videos/TD-15`, revisão AMB-14; library-refs `bullmq`).
4. No aceite: `extractThumbnail` e `buildPlayback` no scratch → `uploadFile` de `videos/{id}/playback.mp4` (`video/mp4`) e `videos/{id}/thumbnail.jpg` (`image/jpeg`) → só então `markReady(id, attempt, metadata, keys)`; 0 linhas → resultado descartado e só registrado em log, sem erro. Um job fantasma que passou da guarda pode sobrescrever as chaves determinísticas depois de outra tentativa ter marcado `ready` — é inofensivo (mesma entrada, mesmos parâmetros, `Upload` substitui o objeto de forma atômica) e **não** deve ganhar lock (per `phase-03-videos/TD-15`, Recommendation e revisão AMB-14; `phase-03-videos/TD-03`, revisão; nota não bloqueante da validação, iteração 17 item 3).
5. Erro transitório (storage, rede, `HeadObject`, URL interna expirada no meio do transcode, ffmpeg): relançar para o retry do BullMQ; na **última** tentativa (`job.attemptsMade + 1 ≥ job.opts.attempts`), aplicar antes `markFailed(id, attempt, 'PROCESSING_ERROR')`. Detalhes técnicos só no log do worker (per `phase-03-videos/TD-12`, Recommendation; `phase-03-videos/TD-07`, revisão PB-12; `phase-03-videos/TD-11`, revisão AMB-7).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit: guarda de início, detecção da última tentativa, classificação da falha do probe (dependências mockadas) | `src/worker/video.processor.spec.ts` |
| `VideoProcessor` | Integration: Postgres + MinIO + ffmpeg reais, `process` chamado com jobs de teste | `src/worker/video.processor.integration-spec.ts` |

**Dependencies:** SI-03.10 (transições), SI-03.22 (`WorkerModule`, scratch), SI-03.24 (ffmpeg; inclui SI-03.23)

**Acceptance criteria:**

- Um job `{ videoId, attempt: 1 }` para um vídeo `processing` com `processing_attempt = 1` e original `h264-aac.mp4` deixa o vídeo `ready` com os metadados, `playback_key = videos/{id}/playback.mp4` e `thumbnail_key = videos/{id}/thumbnail.jpg`, e os dois objetos existem no storage com `video/mp4` e `image/jpeg`.
- Um job com `attempt` diferente do `processing_attempt` do vídeo, ou para um vídeo fora de `processing`, termina com sucesso sem alterar a linha e sem criar objetos no storage.
- Com original `audio-only.m4a`, o vídeo fica `failed` com `NO_VIDEO_STREAM`, o original é removido e o job não é retentado.
- Com original `truncated.mp4` e o storage acessível, o vídeo fica `failed` com `UNSUPPORTED_FORMAT`, sem retry.
- Com o original ausente do storage, o job é retentado e, na terceira tentativa, o vídeo fica `failed` com `PROCESSING_ERROR`.
- Depois de qualquer job, o diretório `{videoId}-{attempt}/` não existe mais em `WORKER_SCRATCH_DIR`.

---

### SI-03.26 — E2E do pipeline completo (upload → processamento → streaming e download)

**Description:** Prova de ponta a ponta os entregáveis da fase — upload direto ao storage, processamento automático, streaming por `Range`, download e URL única — com um caminho feliz e uma rejeição do TD-13, mantendo o tempo de execução baixo.

**Technical actions:**

1. Criar `test/videos-pipeline.e2e-spec.ts` com a aplicação HTTP completa, o consumidor do `WorkerModule` no mesmo processo de teste, bucket de teste e `prefix` BullMQ únicos, e `cleanAllTables` / `obliterate` no setup (per `phase-03-videos/TD-14`, itens 3 e 4).
2. Caminho feliz com `h264-aac.mp4`: `POST /videos` → `POST /videos/:slug/upload/part-urls` → `PUT` de uma única parte (abaixo de 5 MiB, permitido para a última/única parte) **direto no MinIO** pelo helper de `Host` preservado → `POST /videos/:slug/upload/complete` → espera `GET /videos/:slug` chegar a `ready` → `GET /videos/:slug/playback` + `GET` com `Range` → `GET /videos/:slug/download` (per `phase-03-videos/TD-02`, revisão AMB-5; `phase-03-videos/TD-10`, revisão AMB-2; `phase-03-videos/TD-14`, revisão IC-1).
3. Rejeição com `not-video.pdf`: mesmo fluxo até o complete, que responde `422` `INVALID_CONTENT` sem enfileirar job (per `phase-03-videos/TD-13`; `phase-03-videos/TD-14`, item 4).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Pipeline upload → worker → entrega | E2E: HTTP real + MinIO + Redis + ffmpeg | `test/videos-pipeline.e2e-spec.ts` |

**Dependencies:** SI-03.15 (URLs de partes), SI-03.17 (complete), SI-03.19 (playback), SI-03.20 (download), SI-03.25 (worker)

**Acceptance criteria:**

- Os bytes do vídeo só trafegam entre o cliente de teste e o MinIO: nenhuma requisição à API carrega o conteúdo do arquivo.
- Depois do complete `202`, `GET /videos/:slug` chega a `processingStatus: "ready"` com `durationSeconds` ≈ 2, `width: 320`, `height: 180`, `videoCodec: "h264"`.
- O `GET` com `Range: bytes=0-1023` na URL de `GET /videos/:slug/playback` retorna `206 Partial Content`.
- A URL de `GET /videos/:slug/download` entrega o arquivo com `Content-Disposition: attachment; filename="{slug}.mp4"`.
- Dois initiates seguidos geram slugs diferentes, e cada um resolve só o próprio vídeo em `GET /videos/:slug`.
- O complete de `not-video.pdf` retorna `422` com `error: "INVALID_CONTENT"`, o vídeo fica `failed` com `processingErrorCode: "INVALID_CONTENT"` e a fila não recebe job.

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos`. Entidade compartilhada byte a byte entre a API e o worker (mesmo codebase, per `phase-03-videos/TD-06`).

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK — UUID interno, gerado pela aplicação **antes** do insert, porque `original_key` (que contém o UUID) é gravada no mesmo insert (per `phase-03-videos/TD-03`, revisão). Nunca exposto em rota nem em chave pública de URL. |
| slug | varchar(11) | unique, not null — identificador público aleatório de 11 caracteres base64url, gerado no initiate; colisão na unique → gera outro e reinsere (per `phase-03-videos/TD-08`) |
| channel_id | uuid | not null, FK → `channels.id` **`ON DELETE NO ACTION`** — dono do vídeo, resolvido a partir do usuário autenticado (per `phase-03-videos/TD-02`, revisões AMB-3 e TD-02 P-7) |
| title | varchar(100) | not null — 1–100 caracteres (per `phase-03-videos/TD-02`, revisão AMB-3) |
| processing_status | enum `videos_processing_status_enum` (`draft`, `processing`, `ready`, `failed`) | not null, default `draft` (per `phase-03-videos/TD-11`, revisão do enum) |
| processing_error_code | varchar | nullable — preenchido **só** quando `processing_status = failed` e limpo ao voltar para `processing`. Conjunto fechado: `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM` (permanentes) e `PROCESSING_ERROR` (o único reprocessável) (per `phase-03-videos/TD-11`, revisões AMB-7 e IC-3) |
| processing_attempt | integer | not null, default `0` — incrementado no **mesmo update condicional** que leva o vídeo a `processing` (complete → `1`; cada reprocessamento → `n + 1`); nunca revertido pela compensação de enqueue (per `phase-03-videos/TD-12`, revisões AMB-12, AMB-13 e AMB-14) |
| upload_id | varchar | not null — `UploadId` do multipart criado no initiate; nunca exposto ao cliente (per `phase-03-videos/TD-02`, revisões PB-5 e PB-2) |
| declared_size_bytes | bigint | not null — `sizeBytes` declarado no initiate; deriva `totalParts` e é comparado no complete (per `phase-03-videos/TD-02`, revisão PB-4) |
| size_bytes | bigint | nullable — **nulo em `draft`**; recebe o tamanho **real** lido no `HeadObject` do complete (per `phase-03-videos/TD-02`, revisões IC-3 e PB-4; `phase-03-videos/TD-11`, revisão IC-3) |
| original_key | varchar | not null — `videos/{videoUuid}/original`, gravada ao criar o rascunho (per `phase-03-videos/TD-03`, revisão) |
| playback_key | varchar | nullable — `videos/{videoUuid}/playback.mp4`, gravada pelo worker no update condicional para `ready` (per `phase-03-videos/TD-03`, revisão) |
| thumbnail_key | varchar | nullable — `videos/{videoUuid}/thumbnail.jpg`, gravada no mesmo update para `ready` (per `phase-03-videos/TD-03`, revisão) |
| duration_seconds | decimal(10,3) | nullable — preenchido em `ready` (per `phase-03-videos/TD-11`, revisões AMB-4 e TD-11 P-7) |
| width | integer | nullable — preenchido em `ready` (per `phase-03-videos/TD-11`, revisão AMB-4) |
| height | integer | nullable — preenchido em `ready` (per `phase-03-videos/TD-11`, revisão AMB-4) |
| video_codec | varchar | nullable — preenchido em `ready` (per `phase-03-videos/TD-11`, revisão AMB-4) |
| audio_codec | varchar | nullable — `null` em `ready` quando o vídeo não tem áudio (per `phase-03-videos/TD-11`, revisões AMB-4 e P-8) |
| container_format | varchar | nullable — `format_name` do ffprobe **literal**, sem normalizar (ex.: `mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`) (per `phase-03-videos/TD-11`, revisão P-6) |
| bit_rate | bigint | nullable — `null` em `ready` quando o ffprobe não reporta (per `phase-03-videos/TD-11`, revisões AMB-4 e P-8). Origem: `format.bit_rate` do ffprobe, convertido para inteiro (per `phase-03-videos/TD-11`, revisão PB-17). |
| created_at | timestamp | not null, default now() |
| updated_at | timestamp | not null, default now() |

**Relations:** `Channel` has many `Video` (one-to-many, FK `videos.channel_id`)
**Indexes:** unique on `slug`

**Máquina de estados de `processing_status`** (fechada; qualquer outra transição é inválida — per `phase-03-videos/TD-11`, revisões IC-2 e IC-3; todas as transições são **updates condicionais** com o estado de origem no `WHERE`):

| # | Transição | Quem aplica | Condição do `WHERE` | Efeito colateral |
|---|-----------|-------------|---------------------|------------------|
| 1 | `draft → processing` | API, complete | `processing_status = 'draft'` | `size_bytes` = real, `processing_attempt = processing_attempt + 1`; em seguida `add` do job `{videoId}-{n}` (per `phase-03-videos/TD-02`, revisão AMB-11; `phase-03-videos/TD-12`, revisão AMB-14) |
| 2 | `draft → failed` (`INVALID_SIZE` \| `INVALID_CONTENT`) | API, complete | `processing_status = 'draft'` | depois do update, `DeleteObject` do original **best-effort**; nenhum job (per `phase-03-videos/TD-02`, revisão da ordem da rejeição) |
| 3 | `processing → ready` | worker | `processing_status = 'processing' AND processing_attempt = n` | grava metadados, `playback_key`, `thumbnail_key` (per `phase-03-videos/TD-15`, revisão AMB-14) |
| 4 | `processing → failed` (`UNSUPPORTED_FORMAT` \| `NO_VIDEO_STREAM` \| `PROCESSING_ERROR`) | worker; API (compensação de enqueue, sempre `PROCESSING_ERROR`) | worker: `processing_status = 'processing' AND processing_attempt = n`; compensação: `processing_status = 'processing'` | compensação responde 503 `QUEUE_UNAVAILABLE` (per `phase-03-videos/TD-01`, revisões AMB-13, IC-4 e PB-13) |
| 5 | `failed → processing` | API, reprocess | `processing_status = 'failed' AND processing_error_code = 'PROCESSING_ERROR'` | limpa `processing_error_code`, `processing_attempt = processing_attempt + 1`; `add` do job `{videoId}-{n}` (per `phase-03-videos/TD-12`, revisão AMB-12) |

#### Object storage layout

Bucket privado único (`S3_BUCKET`; local: `streamtube-videos`), prefixo por vídeo com o UUID interno, nunca o slug (per `phase-03-videos/TD-03`; `phase-03-videos/TD-04`, revisão PB-8). As chaves são lidas das colunas do vídeo, não derivadas no código (per `phase-03-videos/TD-03`, revisão).

| Key | Writer | Content-Type | Lifecycle |
|-----|--------|--------------|-----------|
| `videos/{videoUuid}/original` | cliente, via partes pré-assinadas do multipart (per `phase-03-videos/TD-02`) | `contentType` declarado no initiate, passado no `CreateMultipartUpload` (per `phase-03-videos/TD-02`, revisão PB-4) | apagado na rejeição do complete (best-effort) e na rejeição permanente por conteúdo no worker (per `phase-03-videos/TD-13`); multipart incompleto abortado após 2 dias (S3: regra de lifecycle da infraestrutura; local: `MINIO_API_STALE_UPLOADS_EXPIRY=48h`) (per `phase-03-videos/TD-12`) |
| `videos/{videoUuid}/playback.mp4` | worker, `@aws-sdk/lib-storage` `Upload` com partes de 64 MiB (per `phase-03-videos/TD-15`) | `video/mp4` | sobrescrito em cada tentativa (chave determinística) |
| `videos/{videoUuid}/thumbnail.jpg` | worker, `@aws-sdk/lib-storage` `Upload` (per `phase-03-videos/TD-15`) | `image/jpeg` | sobrescrito em cada tentativa (chave determinística) |

O bucket fica **sem configuração de CORS** nesta fase (per `phase-03-videos/TD-02`, revisão AMB-1). A aplicação nunca cria buckets nem aplica regras de lifecycle (per `minio-local-image-chainguard/TD-01`, `storage-init` herdado de phase-03-videos/TD-05; `phase-03-videos/TD-12`, revisão de responsabilidade).

### API Contracts

Regras comuns a todas as rotas `/videos` (todas no `VideosController`):

- Exigem `Authorization: Bearer <access_token>` (guard JWT global de phase-02-auth); sem token válido → `401`.
- Rotas endereçadas pelo **slug** de `phase-03-videos/TD-08`, nunca pelo UUID (per `phase-03-videos/TD-02`, revisão PB-1).
- JSON em camelCase (per `phase-03-videos/TD-02`, revisão PB-2).
- Erros no envelope `{ statusCode, error, message }` com código de domínio em `error` (per `phase-02-auth/TD-07`); erro de validação da requisição → `400` `VALIDATION_ERROR` (filtro de validação existente).
- `@Throttle` de **120 requisições por 60 s** no controller (excedido → `429`); o guard global de 10 req/60 s de phase-02-auth não muda (per `phase-03-videos/TD-02`, revisão P-2; `phase-03-videos/TD-10`, revisão P-2).
- Nenhuma rota recebe os bytes do vídeo: initiate, URLs de partes, listagem e complete trafegam só metadados, com custo independente do tamanho do arquivo (per `phase-03-videos/TD-02`, revisão AMB-5).
- Falha de rede ou erro inesperado do storage (cliente interno `S3_ENDPOINT`) → `503` `STORAGE_UNAVAILABLE`, estado do vídeo **inalterado**, detalhe só no log, nunca no corpo (per `phase-03-videos/TD-02`, revisão P-3; `phase-03-videos/TD-04`, revisão P-3).
- Vídeo inexistente ou de outro canal → `404` `VIDEO_NOT_FOUND`, mesma resposta nos dois casos (per `phase-03-videos/TD-10`, revisões AMB-2 e PB-3).
- Cada operação é documentada com decoradores explícitos do `@nestjs/swagger` (`@ApiOperation`, `@ApiResponse` por status com `ApiErrorEnvelope`) e o `openapi.json` commitado é regenerado (per `openapi-docs-nestjs/TD-01`, revisão; `openapi-docs-nestjs/TD-02`).

**`VideoResponse`** — corpo do `GET /videos/:slug`, reutilizado no `201` do initiate (em `video`), no `202` do complete e no `202` do reprocess (per `phase-03-videos/TD-11`, revisões AMB-9, PB-2 e P-8). Campos que não se aplicam ao estado são **omitidos** (não enviados como `null`):

- id: string (uuid)
- slug: string
- title: string
- processingStatus: `draft` | `processing` | `ready` | `failed`
- processingErrorCode: string — **só** em `failed` (`INVALID_CONTENT` | `INVALID_SIZE` | `UNSUPPORTED_FORMAT` | `NO_VIDEO_STREAM` | `PROCESSING_ERROR`)
- durationSeconds: number — só em `ready`
- width: number — só em `ready`
- height: number — só em `ready`
- videoCodec: string — só em `ready`
- audioCodec: string | null — só em `ready`; `null` quando não há áudio
- containerFormat: string — só em `ready`
- bitRate: number | null — só em `ready`; `null` quando o ffprobe não reporta
- sizeBytes: number — só em `ready`
- createdAt: string (date-time)
- updatedAt: string (date-time)

---

#### POST /videos (SI-03.12)

Pré-cadastra o vídeo como `draft` e abre a sessão de upload multipart no storage (per `phase-03-videos/TD-02`, revisões AMB-3, PB-2, PB-4; `phase-03-videos/TD-08`; `phase-03-videos/TD-11`).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- title: string, required — 1–100 caracteres
- fileName: string, required — extensão na allowlist `.mp4`, `.mov`, `.webm`, `.mkv`; **só validado, não persistido**; não precisa corresponder ao `contentType` (per `phase-03-videos/TD-13`, revisões PB-10 e IC-7). Comparação sem distinção de maiúsculas/minúsculas (per `phase-03-videos/TD-13`, revisão PB-16).
- contentType: string, required — um de `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`; **só validado, não persistido**; enviado como `ContentType` do `CreateMultipartUpload` (per `phase-03-videos/TD-13`; `phase-03-videos/TD-02`, revisão PB-4)
- sizeBytes: integer, required — `1` a `10737418240` (10 GiB); `10737418241` → `400` (per `phase-03-videos/TD-02`, revisão AMB-5; `phase-03-videos/TD-13`)

**Response 201:**
- video: `VideoResponse` (`processingStatus: draft`)
- upload: `{ partSizeBytes: 67108864, totalParts: ceil(sizeBytes / partSizeBytes) }`
- O `uploadId` do multipart **nunca** é exposto (per `phase-03-videos/TD-02`, revisão PB-2).

**Error responses:**
- 400 VALIDATION_ERROR: corpo fora das regras acima
- 401: sem token válido
- 503 STORAGE_UNAVAILABLE: falha do `CreateMultipartUpload`; nenhuma linha é criada

---

#### GET /videos/:slug (SI-03.13)

Status do vídeo para o dono (per `phase-03-videos/TD-11`, revisão AMB-9).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:** `VideoResponse`

**Error responses:**
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal

---

#### GET /videos/:slug/upload/parts (SI-03.14)

Lista as partes já gravadas no storage (S3 `ListParts` sobre o `upload_id`, **todas as páginas agregadas** pela API) para o cliente retomar o upload sem estado local (per `phase-03-videos/TD-02`, revisões AMB-10 e PB-2).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- parts: array de `{ partNumber: number, etag: string, sizeBytes: number }`

**Error responses:**
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_IN_UPLOAD: vídeo não está em `draft`; ou `NoSuchUpload` com o vídeo relido fora de `draft`; ou `NoSuchUpload` com o vídeo em `draft` e o objeto original **presente** (per `phase-03-videos/TD-02`, revisões AMB-11, IC-5 e IC-6)
- 410 UPLOAD_EXPIRED: `NoSuchUpload` com o vídeo em `draft` e o objeto original **ausente**; o vídeo continua `draft` (per `phase-03-videos/TD-02`, revisão IC-6)
- 503 STORAGE_UNAVAILABLE: erro do `ListParts` diferente de `NoSuchUpload`, ou erro no `HeadObject` da regra IC-6

---

#### POST /videos/:slug/upload/part-urls (SI-03.15)

Emite URLs pré-assinadas de `UploadPart` assinadas com o presigner **público** (`S3_PUBLIC_ENDPOINT`), re-solicitáveis na retomada (per `phase-03-videos/TD-02`, revisões AMB-10, PB-2, PB-6, PB-7; `phase-03-videos/TD-04`, revisão AMB-8). Antes de assinar, consulta `ListParts` com `MaxParts: 1` sobre o `upload_id` (per `phase-03-videos/TD-02`, revisão PB-7).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- partNumbers: integer[], required — 1 a 100 itens, sem repetidos, cada um inteiro entre `1` e `totalParts` do vídeo (`ceil(declared_size_bytes / 67108864)`)

**Response 200:**
- parts: array de `{ partNumber: number, url: string }`
- expiresAt: string (date-time) — agora + `UPLOAD_PART_URL_TTL_SECONDS` (padrão `3600`)

**Error responses:**
- 400 VALIDATION_ERROR: `partNumbers` fora das regras acima (inclusive número de parte acima de `totalParts`)
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_IN_UPLOAD: vídeo não está em `draft`, ou resolução IC-6 do `NoSuchUpload` (como em `GET /videos/:slug/upload/parts`)
- 410 UPLOAD_EXPIRED: resolução IC-6 do `NoSuchUpload` com o objeto ausente; vídeo continua `draft`
- 503 STORAGE_UNAVAILABLE: erro do `ListParts` diferente de `NoSuchUpload`, ou erro no `HeadObject` da regra IC-6

---

#### POST /videos/:slug/upload/complete (SI-03.17)

Conclui o upload. Ordem fixa: `CompleteMultipartUpload` → `HeadObject` (tamanho) → assinatura (primeiros 4 KB, `GetObject` com `Range: bytes=0-4095`) → update condicional → `add` do job (per `phase-03-videos/TD-02`, revisões IC-3, AMB-11, IC-5, IC-6, IC-8 e da ordem da rejeição; `phase-03-videos/TD-01`, revisões IC-4 e PB-13; `phase-03-videos/TD-13`, revisões P-4 e da relação assinatura × MIME).

- **Caminho normal:** `CompleteMultipartUpload` com o `parts[]` do corpo.
- **Caminho retomado (IC-8):** `CompleteMultipartUpload` responde `NoSuchUpload` → relê o vídeo; fora de `draft` → `409`; em `draft` → `HeadObject` do original: ausente → `410`; presente → continua do tamanho em diante, **ignorando** o `parts[]` (que continua obrigatório e validado).
- **Tamanho (IC-3):** real > `10737418240` **ou** ≠ `declared_size_bytes` → rejeição `INVALID_SIZE`.
- **Assinatura (P-4):** Matroska/WebM = EBML `1A 45 DF A3` no offset 0; ISO-BMFF = caixa `ftyp` no offset 4; QuickTime legado = caixa `moov`, `mdat`, `wide`, `free` ou `skip` no offset 4; qualquer outra coisa → rejeição `INVALID_CONTENT`. Basta corresponder a **qualquer** formato permitido, não ao `contentType` declarado.
- **Objeto sumiu no meio (nota não bloqueante da validação, iteração 21):** `NotFound`/`NoSuchKey` no `HeadObject` de tamanho ou na leitura da assinatura → relê o vídeo; fora de `draft` → `409` `VIDEO_NOT_IN_UPLOAD`; ainda em `draft` → `410` `UPLOAD_EXPIRED` (objeto ausente, mesma regra IC-6).
- **Rejeição:** update condicional `draft → failed` com o código → `DeleteObject` do original (**best-effort**: falha só vai para o log com o id do vídeo e a chave, e o objeto fica órfão) → `422`. Update que afeta 0 linhas → `409` `VIDEO_NOT_IN_UPLOAD`.
- **Sucesso:** update condicional `draft → processing` (grava `size_bytes` real, incrementa `processing_attempt`); 0 linhas → `409`. Depois `add` do job `{videoId}-{n}` com limite `QUEUE_ENQUEUE_TIMEOUT_MS`; falha → compensação condicional `processing → failed` + `PROCESSING_ERROR` e `503` `QUEUE_UNAVAILABLE` (objeto preservado; recuperação via reprocess).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- parts: array, required, ≥ 1 item, de `{ partNumber: integer 1–10000, etag: string não vazia }` — obrigatório e validado também no caminho retomado (per `phase-03-videos/TD-02`, revisão do `parts[]` no complete retomado)

**Response 202:** `VideoResponse` (`processingStatus: processing`)

**Error responses:**
- 400 VALIDATION_ERROR: corpo fora das regras acima
- 400 INVALID_UPLOAD_PARTS: S3 rejeitou o `parts[]` (`InvalidPart` / `InvalidPartOrder` / `EntityTooSmall`); vídeo continua `draft`
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_IN_UPLOAD: vídeo fora de `draft`; `NoSuchUpload` com o vídeo relido fora de `draft`; perdedor do update condicional; objeto sumiu com o vídeo relido fora de `draft`
- 410 UPLOAD_EXPIRED: `NoSuchUpload` (ou objeto sumido) com o vídeo em `draft` e o objeto original ausente; vídeo continua `draft`
- 422 INVALID_SIZE: tamanho real > 10 GiB ou ≠ `sizeBytes` declarado; vídeo vai para `failed` com `INVALID_SIZE`
- 422 INVALID_CONTENT: assinatura fora da allowlist; vídeo vai para `failed` com `INVALID_CONTENT`
- 503 STORAGE_UNAVAILABLE: erro de storage **antes** da transição (`CompleteMultipartUpload` fora de `NoSuchUpload`/`InvalidPart*`/`EntityTooSmall`, `HeadObject`, leitura da assinatura); estado inalterado, o cliente repete o complete
- 503 QUEUE_UNAVAILABLE: `add` do job falhou ou estourou `QUEUE_ENQUEUE_TIMEOUT_MS`; vídeo fica `failed` + `PROCESSING_ERROR`

---

#### POST /videos/:slug/reprocess (SI-03.18)

Reenfileira um vídeo que falhou por erro transitório (per `phase-03-videos/TD-12`, revisões AMB-12, AMB-13, AMB-14, PB-1/PB-2/PB-3 e PB-13).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 202:** `VideoResponse` (`processingStatus: processing`)

**Error responses:**
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_REPROCESSABLE: qualquer estado diferente de `failed` + `PROCESSING_ERROR` (`draft`, `processing`, `ready`, ou `failed` com `INVALID_CONTENT` / `INVALID_SIZE` / `UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM`), inclusive o perdedor de uma chamada concorrente
- 503 QUEUE_UNAVAILABLE: `add` do job falhou ou estourou `QUEUE_ENQUEUE_TIMEOUT_MS`; vídeo volta a `failed` + `PROCESSING_ERROR` (continua reprocessável)

---

#### GET /videos/:slug/playback (SI-03.19)

URL pré-assinada de streaming do `playback.mp4`, assinada com o presigner **público**; um `GET` com `Range` nessa URL retorna `206 Partial Content` (per `phase-03-videos/TD-10`, revisões AMB-2, da validade, PB-1/PB-2/PB-3; `phase-03-videos/TD-09`; `phase-03-videos/TD-04`, revisão AMB-8). Se o player receber `403` por expiração (inclusive num seek por `Range` depois do prazo), pede uma nova URL a esta rota.

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- url: string — `GetObject` de `playback_key`, `expiresIn` = `DELIVERY_URL_TTL_SECONDS` (padrão `3600`)
- expiresAt: string (date-time) — agora + `DELIVERY_URL_TTL_SECONDS`

**Error responses:**
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_READY: vídeo do dono fora de `ready`

---

#### GET /videos/:slug/download (SI-03.20)

URL pré-assinada de download do `playback.mp4` normalizado (o original não é servido nesta fase) com `ResponseContentDisposition: attachment; filename="{slug}.mp4"` (per `phase-03-videos/TD-10`, revisões AMB-2, da validade e PB-1/PB-2/PB-3).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- url: string — `GetObject` de `playback_key` com `ResponseContentDisposition`, `expiresIn` = `DELIVERY_URL_TTL_SECONDS`
- expiresAt: string (date-time) — agora + `DELIVERY_URL_TTL_SECONDS`

**Error responses:**
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_READY: vídeo do dono fora de `ready`

---

#### Validation Rules — Upload session

- `title`: required, string, 1–100 caracteres (per `phase-03-videos/TD-02`, revisão AMB-3)
- `fileName`: required, string, extensão em `.mp4`, `.mov`, `.webm`, `.mkv`, sem cruzar com `contentType` (per `phase-03-videos/TD-13`, revisões PB-10 e IC-7) — comparação sem distinção de maiúsculas/minúsculas (per `phase-03-videos/TD-13`, revisão PB-16)
- `contentType`: required, um de `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` — **sem** `video/x-m4v` (per `phase-03-videos/TD-13`, revisão IC-7)
- `sizeBytes`: required, integer, `1 ≤ sizeBytes ≤ 10737418240` (per `phase-03-videos/TD-13`; `phase-03-videos/TD-02`, revisão AMB-5)
- `partNumbers`: required, integer[], 1–100 itens, únicos, cada um em `1..totalParts` (per `phase-03-videos/TD-02`, revisão PB-2)
- `parts`: required, array com ≥ 1 item; `partNumber` integer 1–10000 (limite de partes do S3, per `phase-03-videos/TD-02`); `etag` string não vazia (per `phase-03-videos/TD-02`, revisões PB-2 e do `parts[]` no complete retomado)

### Authorization Matrix

"Owner" = usuário autenticado dono do canal (`videos.channel_id` = canal do usuário, relação 1:1 de phase-02-auth). Um autenticado que não é dono recebe `404` `VIDEO_NOT_FOUND`, igual a vídeo inexistente, para não revelar existência (per `phase-03-videos/TD-10`, revisão AMB-2; `phase-03-videos/TD-11`, revisão AMB-9; `phase-03-videos/TD-12`, revisão AMB-12). Acesso anônimo/público depende de publicação e visibilidade (fases 04 e 05) e fica fora desta fase.

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ (401) | ✓ (cria no próprio canal) | n/a |
| GET /videos/:slug | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:slug/upload/parts | ✗ (401) | ✗ (404) | ✓ (só em `draft`) |
| POST /videos/:slug/upload/part-urls | ✗ (401) | ✗ (404) | ✓ (só em `draft`) |
| POST /videos/:slug/upload/complete | ✗ (401) | ✗ (404) | ✓ (só em `draft`) |
| POST /videos/:slug/reprocess | ✗ (401) | ✗ (404) | ✓ (só `failed` + `PROCESSING_ERROR`) |
| GET /videos/:slug/playback | ✗ (401) | ✗ (404) | ✓ (só em `ready`) |
| GET /videos/:slug/download | ✗ (401) | ✗ (404) | ✓ (só em `ready`) |

### Error Catalog

Envelope herdado: `{ statusCode, error, message }`, com o código de domínio em `error` (per `phase-02-auth/TD-07`). Exceções de domínio estendem `DomainException`.

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | Qualquer rota `/videos/:slug` com vídeo inexistente ou de outro canal (per `phase-03-videos/TD-10`, revisão PB-3) |
| VIDEO_NOT_IN_UPLOAD | 409 | Listagem de partes, URLs de partes ou complete com vídeo fora de `draft`; `NoSuchUpload` resolvido como consumido por concorrente (revisões IC-5/IC-6); perdedor do update condicional do complete (per `phase-03-videos/TD-02`, revisões AMB-11, IC-5, IC-6, IC-8) |
| UPLOAD_EXPIRED | 410 | `NoSuchUpload` com o vídeo em `draft` e o objeto original ausente; vídeo continua `draft` (per `phase-03-videos/TD-02`, revisões AMB-11 e IC-6) |
| INVALID_UPLOAD_PARTS | 400 | S3 rejeitou o `parts[]` do complete (`InvalidPart` / `InvalidPartOrder` / `EntityTooSmall` — parte que não é a última com menos de 5 MiB); vídeo continua `draft` (per `phase-03-videos/TD-02`, revisões AMB-11 e EntityTooSmall) |
| INVALID_SIZE | 422 | Complete: tamanho real do objeto > 10 GiB ou ≠ `sizeBytes` declarado; vídeo → `failed` + `INVALID_SIZE` (per `phase-03-videos/TD-02`, revisão IC-3; `phase-03-videos/TD-11`, revisão IC-3) |
| INVALID_CONTENT | 422 | Complete: assinatura do container nos primeiros 4 KB fora da allowlist; vídeo → `failed` + `INVALID_CONTENT` (per `phase-03-videos/TD-13`, revisão P-4; `phase-03-videos/TD-11`, revisão IC-2) |
| VIDEO_NOT_REPROCESSABLE | 409 | Reprocess de vídeo fora de `failed` + `PROCESSING_ERROR`, inclusive perdedor de chamada concorrente (per `phase-03-videos/TD-11`, revisão IC-2; `phase-03-videos/TD-12`, revisão AMB-12) |
| VIDEO_NOT_READY | 409 | Playback/download de vídeo do dono fora de `ready` (per `phase-03-videos/TD-10`, revisão AMB-2) |
| QUEUE_UNAVAILABLE | 503 | `add` do job falhou ou estourou `QUEUE_ENQUEUE_TIMEOUT_MS` no complete ou no reprocess; compensação aplicada (per `phase-03-videos/TD-01`, revisões AMB-13, IC-4, PB-13; `phase-03-videos/TD-12`, revisões AMB-13 e PB-13) |
| STORAGE_UNAVAILABLE | 503 | Falha de rede ou erro inesperado do storage no initiate, listagem de partes, URLs de partes ou complete (antes da transição); estado inalterado, detalhe só no log (per `phase-03-videos/TD-02`, revisão P-3; `phase-03-videos/TD-04`, revisão P-3) |

**Códigos de falha persistidos (`processing_error_code`, expostos em `VideoResponse.processingErrorCode`)** — não são respostas HTTP de erro; o detalhe técnico vai só para o log do worker (per `phase-03-videos/TD-11`, revisões AMB-7, IC-3, PB-14, IC-10):

| processingErrorCode | Origem | Reprocessável |
|---------------------|--------|---------------|
| INVALID_CONTENT | complete — assinatura fora da allowlist | não |
| INVALID_SIZE | complete — tamanho real > 10 GiB ou ≠ declarado | não |
| UNSUPPORTED_FORMAT | worker — `format_name` fora de {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`}, ou ffprobe com saída ≠ 0 / sem JSON válido depois de um `HeadObject` bem-sucedido do original | não |
| NO_VIDEO_STREAM | worker — nenhum stream de vídeo com `disposition.attached_pic = 0` (inclui arquivo só com capa) ou duração ≤ 0 | não |
| PROCESSING_ERROR | worker — falha transitória com as 3 tentativas esgotadas; API — compensação de falha de enqueue | **sim** (único) |

### Events/Messages

#### Job `process` na fila `video-processing`

**Payload:**

```json
{ "videoId": "uuid", "attempt": 1 }
```

**Job options:** `jobId` = `{videoId}-{attempt}` (separador `-`, porque o BullMQ proíbe `:` em `jobId` customizado), `attempts: 3`, `backoff: { type: 'exponential', delay: 30000 }` (30 s, 60 s); o job que falhou fica retido (`removeOnFail`) e não bloqueia o job do reprocessamento seguinte, que tem outro `jobId` (per `phase-03-videos/TD-12`, revisões AMB-12 e AMB-14).
**Producer:** `VideosService` na API, no complete (`attempt = 1`) e no reprocess (`attempt = n + 1`), sempre **depois** do update condicional para `processing` e com limite `QUEUE_ENQUEUE_TIMEOUT_MS` (padrão 5000 ms); conexão Redis do produtor com `enableOfflineQueue: false`; falha → compensação + `503` `QUEUE_UNAVAILABLE` (per `phase-03-videos/TD-01`, revisões AMB-13, IC-4, PB-13)
**Consumer:** `VideoProcessor` (`@Processor`) registrado **só** no módulo do worker, no container próprio do worker; `lockDuration` padrão (30 s) e `maxStalledCount: 1` explícitos; evento `stalled` registrado em log (per `phase-03-videos/TD-06`; `phase-03-videos/TD-15`, revisão AMB-15)
**Trigger:** vídeo entra em `processing` (transição 1 no complete ou 5 no reprocess)
**Delivery semantics:** at-least-once — Redis com AOF (`appendonly yes`) preserva jobs aceitos num restart; um `add` que estoura o limite mas chega ao Redis vira job "fantasma", descartado pela guarda de tentativa do worker (vídeo fora de `processing` ou `processing_attempt ≠ attempt` → job encerra com sucesso sem escrever) (per `phase-03-videos/TD-01`, revisões AMB-13 e PB-13; `phase-03-videos/TD-15`, revisão AMB-14)

**Resultado do job no worker:**

| Situação | Retry do BullMQ | Efeito no vídeo |
|----------|-----------------|-----------------|
| Guarda de início falha (fantasma / tentativa antiga) | não (sucesso sem escrita) | nenhum |
| Sucesso | — | transição 3 → `ready` (condicional por tentativa) |
| `UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM` | não (permanente) | transição 4 → `failed` com o código; original apagado best-effort depois do update (per `phase-03-videos/TD-13`) |
| Erro transitório (storage, rede, `HeadObject`, URL interna expirada no meio do transcode, ffmpeg) | sim, até 3 tentativas | na última tentativa: transição 4 → `failed` + `PROCESSING_ERROR` |
| Update final afeta 0 linhas | não | nenhum; resultado descartado e registrado em log (per `phase-03-videos/TD-15`, revisão AMB-14) |

---

## Dependency Map

SI-03.1 (root)
├── SI-03.3 — depends on SI-03.1 (mesmo `compose.yaml`) + SI-03.2 (chaves `S3_*`)
│   └── SI-03.4 — depends on SI-03.1, SI-03.2, SI-03.3 (ffmpeg, config e MinIO para fixtures e helpers)
│       ├── SI-03.7 — depends on SI-03.2, SI-03.3, SI-03.4 (config, MinIO e bucket de teste)
│       │   └── SI-03.8 — depends on SI-03.7 (clientes e erros de storage)
│       ├── SI-03.9 — depends on SI-03.1, SI-03.2, SI-03.4 (Redis, config `queue`, helper de fila)
│       ├── SI-03.11 — depends on SI-03.4 (fixtures)
│       └── SI-03.23 — depends on SI-03.4 + SI-03.8 (fixtures, URL interna)
│           └── SI-03.24 — depends on SI-03.23 (análise do probe)
SI-03.2 (root)
SI-03.5 (root)
└── SI-03.10 — depends on SI-03.5 (entidade antes das transições)
SI-03.6 (root, independent)

SI-03.12 — depends on SI-03.6, SI-03.8, SI-03.9, SI-03.10, SI-03.11 (módulos e utilitários antes do primeiro endpoint)
└── SI-03.13 — depends on SI-03.12 (controller e `VideoResponse`)
    ├── SI-03.14 — depends on SI-03.12, SI-03.13 (`getOwned`)
    │   ├── SI-03.15 — depends on SI-03.14 (`assertInUpload`, `resolveMissingUpload`)
    │   └── SI-03.16 — depends on SI-03.11 + SI-03.14 (assinatura, regra IC-6)
    │       └── SI-03.17 — depends on SI-03.9, SI-03.10, SI-03.16 (produtor, transições, fase de storage)
    ├── SI-03.18 — depends on SI-03.9, SI-03.10, SI-03.13 (produtor, transições, posse)
    └── SI-03.19 — depends on SI-03.8 + SI-03.13 (presigner de entrega, posse)
        └── SI-03.20 — depends on SI-03.19 (DTO de entrega)
SI-03.21 — depends on SI-03.12, SI-03.13, SI-03.14, SI-03.15, SI-03.17, SI-03.18, SI-03.19, SI-03.20 (todas as rotas antes do export)

SI-03.22 — depends on SI-03.3, SI-03.8, SI-03.9, SI-03.10 (`storage-init`, storage, fila, estado)
└── SI-03.25 — depends on SI-03.10, SI-03.22, SI-03.24 (transições, worker, ffprobe/ffmpeg)
    └── SI-03.26 — depends on SI-03.15, SI-03.17, SI-03.19, SI-03.20, SI-03.25 (rotas do fluxo e worker)

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências, ffmpeg e Redis no ambiente local
- [ ] SI-03.2 — Configurar namespaces de storage, fila e worker
- [ ] SI-03.3 — Infra: MinIO e storage-init no Compose
- [ ] SI-03.4 — Suporte de teste: fixtures de vídeo e helpers de storage e fila
- [ ] SI-03.5 — Criar entidade Video e migration da tabela videos
- [ ] SI-03.6 — Declarar exceções de domínio do catálogo de vídeo
- [ ] SI-03.7 — Criar StorageModule com clientes interno/público e operações multipart
- [ ] SI-03.8 — Estender o storage com operações de objeto, upload de saídas e URLs pré-assinadas
- [ ] SI-03.9 — Criar QueueModule com a fila video-processing e o produtor do job
- [ ] SI-03.10 — Implementar o canal do usuário e as transições condicionais do vídeo
- [ ] SI-03.11 — Criar gerador de slug e detector de assinatura de container
- [ ] SI-03.12 — Endpoint POST /videos (initiate)
- [ ] SI-03.13 — Endpoint GET /videos/:slug (status do dono)
- [ ] SI-03.14 — Endpoint GET /videos/:slug/upload/parts
- [ ] SI-03.15 — Endpoint POST /videos/:slug/upload/part-urls
- [ ] SI-03.16 — Implementar a fase de storage do complete (multipart, retomada, tamanho e assinatura)
- [ ] SI-03.17 — Endpoint POST /videos/:slug/upload/complete
- [ ] SI-03.18 — Endpoint POST /videos/:slug/reprocess
- [ ] SI-03.19 — Endpoint GET /videos/:slug/playback (URL de streaming)
- [ ] SI-03.20 — Endpoint GET /videos/:slug/download (URL de download)
- [ ] SI-03.21 — Regenerar openapi.json com os endpoints de vídeo
- [ ] SI-03.22 — Criar topologia do worker: entrypoint, WorkerModule, scratch e container
- [ ] SI-03.23 — Implementar ffprobe e a análise do probe (aceitação, seleção de streams e metadados)
- [ ] SI-03.24 — Implementar ffmpeg do worker (thumbnail e playback.mp4)
- [ ] SI-03.25 — Implementar VideoProcessor (consumo do job, saídas e transições finais)
- [ ] SI-03.26 — E2E do pipeline completo (upload → processamento → streaming e download)

**Full test suites:**

- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`cd nestjs-project && docker compose exec nestjs-api npm run build`)
