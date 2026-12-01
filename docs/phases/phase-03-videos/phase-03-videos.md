---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-01T17:36:29-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-01T17:22:35-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T17:29:34-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-01T15:52:26-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no `nestjs-project` o backend de upload e processamento de vídeos — serviço de armazenamento de arquivos (vídeos e thumbnails), serviço de processamento em segundo plano (filas), upload de até 10GB sem impacto na performance com pré-cadastro automático do vídeo como rascunho, processamento automático (extração de duração e metadados) com geração de thumbnail, URL única por vídeo, reprodução via streaming e download pelo usuário — de modo que upload de até 10GB, processamento automático, streaming e URLs únicas estejam funcionando.

---

## Step Implementations

### SI-03.1 — Infra: dependências, Redis, MinIO e ffmpeg no ambiente de desenvolvimento

**Description:** Instala as bibliotecas de fila e storage e sobe a infraestrutura local (Redis com AOF, MinIO fixado, ffmpeg na imagem de dev) da qual todos os SIs seguintes dependem.

**Technical actions:**

1. Instalar em `nestjs-project/package.json`: `@nestjs/bullmq`, `bullmq` (per `phase-03-videos/TD-01`), `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-04`) e `@aws-sdk/lib-storage` **fixado na mesma versão** de `@aws-sdk/client-s3` (per `phase-03-videos/TD-15`; versões em `library-refs.md`).
2. Adicionar ao `nestjs-project/compose.yaml` o serviço `redis` com persistência AOF (`appendonly yes`), `maxmemory-policy noeviction` e volume nomeado; incluir `redis` no `depends_on` de `nestjs-api` (per `phase-03-videos/TD-01`, revisão AMB-13).
3. Adicionar ao `compose.yaml` o serviço `minio` com a última imagem oficial **fixada por tag**, com comentário explicando o pin (stand-in de S3 só para dev), volume nomeado e `MINIO_API_STALE_UPLOADS_EXPIRY=48h` (intervalo de cleanup no padrão); incluir `minio` no `depends_on` de `nestjs-api` (per `phase-03-videos/TD-05`; `phase-03-videos/TD-12`, revisão MinIO).
4. Instalar o pacote `ffmpeg` da distro no `nestjs-project/Dockerfile.dev` (dev/test only — a imagem de produção da API fica sem ffmpeg) (per `phase-03-videos/TD-14` (1); `phase-03-videos/TD-06`).
5. Documentar no `nestjs-project/CLAUDE.md` (ou README) que a regra de lifecycle `AbortIncompleteMultipartUpload` de 2 dias sobre o prefixo `videos/` do bucket S3 de produção é responsabilidade da infraestrutura e que a aplicação nunca chama `PutBucketLifecycleConfiguration` (per `phase-03-videos/TD-12`, revisão de responsabilidade do lifecycle).

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up` sobe `redis` e `minio` junto com `nestjs-api`, `db` e `mailpit`, sem erro.
- `redis-cli CONFIG GET appendonly` no serviço `redis` retorna `yes`, e `CONFIG GET maxmemory-policy` retorna `noeviction`.
- `ffmpeg -version` e `ffprobe -version` executam com sucesso dentro do container `nestjs-api`.
- O MinIO responde em `http://minio:9000` a partir do container `nestjs-api` (nome do serviço Compose, nunca `localhost`).
- `npm ls @aws-sdk/client-s3 @aws-sdk/lib-storage` mostra as duas bibliotecas na mesma versão.

---

### SI-03.2 — Configurar namespaces de storage, fila e worker

**Description:** Declara e valida no boot as variáveis de ambiente de S3/MinIO, Redis e scratch do worker, seguindo o padrão `registerAs` + Joi herdado da fase 01.

**Technical actions:**

1. Criar `src/config/storage.config.ts` — `registerAs('storage', …)` com `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE` (boolean) e o TTL das URLs de entrega em segundos, default `3600`, configurável por variável de ambiente (per `phase-03-videos/TD-04`; `phase-03-videos/TD-10`, revisão iteração 9; padrão `phase-01-configuracao-base/TD-01`, `phase-01-configuracao-base/TD-03`).
2. Criar `src/config/queue.config.ts` — `registerAs('queue', …)` com `REDIS_URL` (per `phase-03-videos/TD-01`; chave conforme `library-refs.md` § `@nestjs/bullmq`) e `src/config/worker.config.ts` — `registerAs('worker', …)` com `WORKER_SCRATCH_DIR` (per `phase-03-videos/TD-15`).
3. Estender `src/config/env.validation.ts` com as novas chaves: obrigatórias `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT` (URIs), `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `REDIS_URL`; `S3_FORCE_PATH_STYLE` boolean com default; TTL de entrega numérico positivo com default `3600`; `WORKER_SCRATCH_DIR` obrigatória (per `phase-01-configuracao-base/TD-02`).
4. Registrar `storageConfig`, `queueConfig` e `workerConfig` no `load` de `ConfigModule.forRoot` em `src/app.module.ts`.
5. Adicionar as chaves ao `.env` de desenvolvimento com hosts de serviço Compose (`S3_ENDPOINT=http://minio:9000`, `REDIS_URL=redis://redis:6379`) e `S3_PUBLIC_ENDPOINT` com o endereço alcançável pelo navegador; testes usam `S3_BUCKET=streamtube-media-test` (per `phase-03-videos/TD-04`; `phase-03-videos/TD-14` (3)).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: boot falha sem `S3_ENDPOINT` / `REDIS_URL` / `WORKER_SCRATCH_DIR`, falha com URI inválida, aplica defaults de `S3_FORCE_PATH_STYLE` e do TTL | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — os serviços `redis` e `minio` precisam existir para os valores do `.env` apontarem para eles.

**Acceptance criteria:**

- A aplicação não sobe quando qualquer chave obrigatória nova está ausente, e a mensagem de erro do Joi nomeia a chave.
- Com `S3_FORCE_PATH_STYLE` e o TTL de entrega omitidos, os valores injetados via `ConfigType<typeof storageConfig>` são o default booleano e `3600`.
- Nenhum valor default de host de serviço usa `localhost` ou `127.0.0.1`.

---

### SI-03.3 — Criar entidade Video e migration da tabela videos

**Description:** Materializa a tabela `videos`, o enum `video_processing_status` e as colunas de chaves de storage, compartilhados byte a byte pela API e pelo worker.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` — entidade `Video` com as colunas de `### Data Model → Video` verbatim: `id` `@PrimaryColumn('uuid')` (sem default no banco), `slug` varchar(11) unique, `title` varchar(100), `channel_id` FK → `channels.id` (many-to-one, sem lado inverso), `processing_status` enum default `'draft'`, `processing_error_code`, `processing_attempt` default `0`, `upload_id`, `original_key` NOT NULL, `playback_key` / `thumbnail_key` nullable, `declared_size_bytes`, `size_bytes`, metadados (`duration_seconds` decimal(10,3), `width`, `height`, `video_codec`, `audio_codec`, `container_format`, `bit_rate`), `created_at` / `updated_at` (per `phase-03-videos/TD-03`, revisão; `phase-03-videos/TD-11`, revisões AMB-4, AMB-7, IC-3; `phase-03-videos/TD-12`, revisão AMB-14; `phase-03-videos/TD-08`).
2. Criar `src/videos/video-processing-status.ts` — enum `VideoProcessingStatus` (`draft`, `processing`, `ready`, `failed`) e união `VideoProcessingErrorCode` (`INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`, `PROCESSING_ERROR`), importados pela entidade e pelo worker (per `phase-03-videos/TD-06`; `phase-03-videos/TD-11`).
3. Declarar column transformers `string → number` para `declared_size_bytes`, `size_bytes`, `bit_rate` e `duration_seconds` (bigint/decimal chegam do `pg` como string).
4. Gerar `src/database/migrations/{timestamp}-CreateVideos.ts` — tipo enum, tabela, FK para `channels`, índice único em `slug` e índice em `channel_id`; `down` remove tabela e tipo.
5. Atualizar `cleanAllTables` em `src/test/create-test-data-source.ts` para apagar `videos` antes de `channels`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unique `slug`, defaults (`processing_status = 'draft'`, `processing_attempt = 0`), FK de `channel_id`, NOT NULL de `original_key` / `upload_id` / `declared_size_bytes`, transformers devolvem `number` | `src/videos/entities/video.entity.integration-spec.ts` |
| Migration `CreateVideos` | Integration: `up` cria tabela/enum/índices e `down` reverte | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Inserir um vídeo sem informar `processing_status` e `processing_attempt` persiste `'draft'` e `0`.
- Inserir dois vídeos com o mesmo `slug` viola a constraint única.
- Inserir um vídeo com `channel_id` inexistente viola a FK.
- Inserir um vídeo sem `original_key` viola NOT NULL; `playback_key` e `thumbnail_key` aceitam `NULL`.
- Um vídeo lido do banco expõe `declared_size_bytes`, `size_bytes`, `bit_rate` e `duration_seconds` como `number`.
- `npm run migration:run` seguido de `migration:revert` deixa o schema sem `videos` nem `video_processing_status`.

---

### SI-03.4 — Declarar exceções de domínio do catálogo de vídeo

**Description:** Adiciona as exceções de domínio do `### Error Catalog → HTTP error codes` para que os serviços de vídeo nunca lancem exceções HTTP do Nest e o `DomainExceptionFilter` existente produza o envelope herdado.

**Technical actions:**

1. Adicionar a `src/common/exceptions/domain.exception.ts` as subclasses de `DomainException`, com `errorCode`, status HTTP e mensagem exatamente como no catálogo: `VideoNotFoundException` (`VIDEO_NOT_FOUND`, 404), `VideoNotInUploadException` (`VIDEO_NOT_IN_UPLOAD`, 409), `UploadExpiredException` (`UPLOAD_EXPIRED`, 410), `InvalidUploadPartsException` (`INVALID_UPLOAD_PARTS`, 400), `InvalidSizeException` (`INVALID_SIZE`, 422), `InvalidContentException` (`INVALID_CONTENT`, 422), `QueueUnavailableException` (`QUEUE_UNAVAILABLE`, 503), `VideoNotReadyException` (`VIDEO_NOT_READY`, 409), `VideoNotReprocessableException` (`VIDEO_NOT_REPROCESSABLE`, 409) (per `phase-02-auth/TD-07`; `phase-03-videos/TD-02`, `phase-03-videos/TD-10`, `phase-03-videos/TD-11`, `phase-03-videos/TD-12`, `phase-03-videos/TD-13`, `phase-03-videos/TD-01`).
2. Adicionar `PartNumberOutOfRangeException` com `errorCode` `VALIDATION_ERROR` (400), para a regra `1..partCount` de `partNumbers`, que depende da linha do vídeo e não pode ser checada pelo DTO (`### API Contracts → POST /videos/:slug/upload/part-urls`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `DomainExceptionFilter` | Unit: um caso parametrizado por exceção nova, verificando `statusCode`, `error` e `message` | `src/common/filters/domain-exception.filter.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Cada exceção nova, lançada por um serviço, vira uma resposta HTTP com o status e o `error` (código de domínio) do `### Error Catalog`, no envelope `{ statusCode, error, message }`.
- Nenhum serviço da fase importa `HttpException` ou subclasses de `@nestjs/common` para sinalizar erros de domínio.

---

### SI-03.5 — Criar StorageModule com clientes interno/público e operações multipart

**Description:** Encapsula o S3/MinIO num módulo próprio com os dois clientes exigidos pelo split de endpoints e as operações multipart do upload direto ao storage.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` — providers de dois `S3Client`: **interno** (`S3_ENDPOINT`, usado para todas as chamadas da API e do worker) e **público** (`S3_PUBLIC_ENDPOINT`, usado **só** para assinar URLs entregues a clientes), ambos com `forcePathStyle` de `S3_FORCE_PATH_STYLE`; exporta `StorageService` (per `phase-03-videos/TD-04`, revisão AMB-8).
2. Criar `src/storage/storage.service.ts` com as operações multipart sobre o bucket `S3_BUCKET`: `createMultipartUpload(key)` → `uploadId`; `presignUploadPart(key, uploadId, partNumber, expiresIn)` com o presigner público; `listParts(key, uploadId, { maxParts? })` paginando até esgotar e devolvendo `{ partNumber, etag, size }` ordenado; `completeMultipartUpload(key, uploadId, parts)` (per `phase-03-videos/TD-02`, revisão AMB-10).
3. Criar `src/storage/storage.errors.ts` — erros internos do módulo (não são exceções HTTP): `UploadNotFoundError` para `NoSuchUpload` e `InvalidUploadPartsError` para `InvalidPart` / `InvalidPartOrder`, lançados pelas operações multipart para `VideosService` traduzir (per `phase-03-videos/TD-02`, revisões AMB-11, IC-5).
4. Criar `src/test/minio.ts` — helper de teste que cria o bucket de teste (`S3_BUCKET=streamtube-media-test`) no setup e remove as chaves por suite (per `phase-03-videos/TD-14` (3)).
5. Criar `src/test/presigned-request.ts` — helper que envia uma requisição pré-assinada para `S3_ENDPOINT` **preservando o header `Host`** da URL assinada para `S3_PUBLIC_ENDPOINT` (per `phase-03-videos/TD-14`, revisão IC-1).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageModule` | Unit: compilation test | `src/storage/storage.module.spec.ts` |
| `StorageService` (multipart) | Integration (MinIO real): create → PUT de parte via URL pré-assinada + helper de `Host` → `listParts` → complete; `NoSuchUpload` → `UploadNotFoundError`; `ETag` errado → `InvalidUploadPartsError`; URL de parte tem host de `S3_PUBLIC_ENDPOINT` | `src/storage/storage.service.integration-spec.ts` |

**Dependencies:** SI-03.1 (bibliotecas AWS SDK + serviço `minio`), SI-03.2 (`storageConfig`)

**Acceptance criteria:**

- Uma URL de `UploadPart` assinada pelo serviço tem o host de `S3_PUBLIC_ENDPOINT`, e um `PUT` dela enviado ao MinIO interno com o `Host` original é aceito e devolve `ETag`.
- `listParts` de um upload com N partes enviadas devolve exatamente N itens ordenados por `partNumber`, cada um com `etag` e `size`.
- `completeMultipartUpload` com a lista correta monta o objeto na chave informada.
- Operar sobre um `uploadId` abortado ou inexistente resulta em `UploadNotFoundError`; completar com `ETag` que não corresponde resulta em `InvalidUploadPartsError`.

---

### SI-03.6 — Estender StorageService com operações de objeto, URLs de entrega e upload de saídas

**Description:** Completa a superfície de storage usada pelo complete (tamanho, assinatura, remoção), pela entrega (streaming/download) e pelo worker (URL interna de leitura, upload das saídas).

**Technical actions:**

1. Adicionar a `StorageService`: `headObject(key)` → `{ size }` ou `null` quando o objeto não existe; `getObjectRange(key, start, end)` → `Buffer` (usado com `bytes=0-4095`); `deleteObject(key)` (per `phase-03-videos/TD-02`, revisões IC-3, IC-6; `phase-03-videos/TD-13`).
2. Adicionar `presignDeliveryGet(key, { contentDisposition? })` — `GetObjectCommand` assinado com o presigner **público**, `expiresIn` = TTL de entrega de `storageConfig`, devolvendo `{ url, expiresAt }` (shape de `DeliveryUrlResponse`), com `ResponseContentDisposition` quando informado (per `phase-03-videos/TD-10`, revisão iteração 9; `phase-03-videos/TD-04`, revisão AMB-8).
3. Adicionar `presignInternalGet(key)` — `GetObjectCommand` assinado com o presigner **interno** (`S3_ENDPOINT`), para a entrada do ffprobe/ffmpeg; nunca entregue a cliente (per `phase-03-videos/TD-07`, revisão AMB-8).
4. Adicionar `uploadFile(key, filePath, contentType)` — `@aws-sdk/lib-storage` `Upload` com o cliente interno, `Body` = `createReadStream`, `ContentLength` lido via `stat`, `partSize` 64 MiB, `queueSize` 4, `leavePartsOnError: false` (per `phase-03-videos/TD-15`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` (objeto/entrega/upload) | Integration (MinIO real): `headObject` existente/inexistente, range de 4 KB, delete; GET `Range` na URL de entrega (via helper de `Host`) → `206`; URL de download devolve `Content-Disposition: attachment; filename="…"`; URL interna legível de dentro do container; `uploadFile` grava `Content-Type` informado | `src/storage/storage.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — estende o `StorageService` e reutiliza os helpers de teste.

**Acceptance criteria:**

- `headObject` de uma chave inexistente devolve `null`, sem lançar erro.
- Um GET com `Range: bytes=0-1023` sobre a URL devolvida por `presignDeliveryGet` responde `206 Partial Content` com 1024 bytes.
- A URL de entrega com `contentDisposition` faz o storage responder `Content-Disposition: attachment; filename="{valor informado}"`.
- `expiresAt` devolvido fica a TTL de entrega (default 3600 s) do instante da assinatura.
- A URL de `presignInternalGet` tem o host de `S3_ENDPOINT` e é legível por um processo dentro do Compose.
- Um arquivo enviado por `uploadFile` com `video/mp4` é servido com `Content-Type: video/mp4`.

---

### SI-03.7 — Criar QueueModule com a fila video-processing e o contrato do job

**Description:** Conecta a aplicação ao Redis via BullMQ e fixa, num único lugar compartilhado por API e worker, o nome da fila, o payload e as opções do job `process`.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` — `BullModule.forRootAsync` com `connection: { url }` de `queueConfig` (`REDIS_URL`) e `BullModule.registerQueue({ name: 'video-processing' })`, exportando o `BullModule` registrado (per `phase-03-videos/TD-01`).
2. Criar `src/queue/video-processing.job.ts` — constantes `VIDEO_PROCESSING_QUEUE = 'video-processing'` e `PROCESS_JOB = 'process'`, tipo `ProcessVideoJobData = { videoId: string; attempt: number }` (sem chaves de storage) e `buildProcessJobOptions(videoId, attempt)` → `{ jobId: '{videoId}-{attempt}', attempts: 3, backoff: { type: 'exponential', delay: 30000 } }`, sem `removeOnFail` (jobs falhos retidos) (per `### Events/Messages`; `phase-03-videos/TD-12`, revisões AMB-12, AMB-14).
3. Criar `src/test/bullmq.ts` — helper de teste com `prefix` BullMQ único por execução e `queue.obliterate({ force: true })` para o `beforeEach` (per `phase-03-videos/TD-14` (3)).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `QueueModule` | Unit: compilation test com Redis real | `src/queue/queue.module.spec.ts` |
| `buildProcessJobOptions` | Unit: `jobId` com separador `-`, `attempts: 3`, backoff exponencial de 30000 ms | `src/queue/video-processing.job.spec.ts` |

**Dependencies:** SI-03.1 (bibliotecas BullMQ + serviço `redis`), SI-03.2 (`queueConfig`)

**Acceptance criteria:**

- A aplicação sobe conectada ao Redis do Compose e a fila `video-processing` aceita um `add`.
- O `jobId` gerado para `(videoId, 2)` é `{videoId}-2` e nunca contém `:`.
- Um job adicionado com as opções do contrato fica com `attempts = 3` e backoff exponencial de 30 s.

---

### SI-03.8 — Implementar as transições condicionais de processing_status

**Description:** Concentra num único serviço as cinco transições da máquina de estados como `UPDATE … WHERE` condicionais, usadas pela API (complete, reprocess, compensações) e pelo worker.

**Technical actions:**

1. Criar `src/videos/video-status-transitions.service.ts` — cada método é um único `UPDATE … WHERE … RETURNING` e devolve o resultado da corrida (0 linhas = perdeu) (per `### Data Model → State machine`; `phase-03-videos/TD-11`, revisão IC-2):
   - `startFromDraft(id, sizeBytes)` → transição 1 (`WHERE processing_status = 'draft'`; `size_bytes`, `processing_attempt = processing_attempt + 1`, `processing_error_code = NULL`) → `attempt | null`;
   - `rejectFromDraft(id, code, sizeBytes)` → transição 2 (`WHERE processing_status = 'draft'`) → `boolean`;
   - `restartFromFailed(id)` → transição 5 (`WHERE processing_status = 'failed' AND processing_error_code = 'PROCESSING_ERROR'`; limpa o código, incrementa `processing_attempt`) → `attempt | null` (per `phase-03-videos/TD-12`, revisões AMB-12, AMB-14).
2. No mesmo serviço: `markReady(id, attempt, metadata, { playbackKey, thumbnailKey })` → transição 3 e `failFromProcessing(id, attempt, code)` → transição 4, ambos com guarda `processing_status = 'processing' AND processing_attempt = attempt` → `boolean`. `markReady` grava metadados **e** `playback_key` / `thumbnail_key` no mesmo `UPDATE` (per `phase-03-videos/TD-03`, revisão; `phase-03-videos/TD-15`, revisão AMB-14; `phase-03-videos/TD-01`, revisão IC-4).
3. Criar `src/videos/videos.module.ts` — `TypeOrmModule.forFeature([Video])`, provider `VideoStatusTransitionsService`, exportando-o junto com o `TypeOrmModule` para o worker (per `phase-03-videos/TD-06`); registrar `VideosModule` em `AppModule`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoStatusTransitionsService` | Integration (Postgres real): cada transição a partir do estado válido e de estados inválidos (0 linhas); duas chamadas concorrentes de `startFromDraft` / `restartFromFailed` → só uma vence; `markReady` com `attempt` antigo não grava metadados nem chaves; contador nunca é revertido | `src/videos/video-status-transitions.service.integration-spec.ts` |
| `VideosModule` | Unit: compilation test | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.3 — opera sobre a entidade `Video` e o enum.

**Acceptance criteria:**

- `startFromDraft` sobre um vídeo `draft` o leva a `processing` com `processing_attempt = 1` e `processing_error_code = NULL`; sobre qualquer outro estado não altera a linha e devolve `null`.
- Duas chamadas concorrentes de `startFromDraft` sobre o mesmo vídeo resultam em exatamente uma vencedora.
- `restartFromFailed` só afeta vídeos `failed` com `PROCESSING_ERROR`; para `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT` ou `NO_VIDEO_STREAM` devolve `null` sem alterar a linha.
- `markReady` com `attempt` diferente de `processing_attempt` não grava `ready`, metadados, `playback_key` nem `thumbnail_key`.
- `failFromProcessing` grava o código e mantém `playback_key` / `thumbnail_key` `NULL`.

---

### SI-03.9 — Endpoint POST /videos (initiate)

**Route:** POST /videos
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Authenticated (qualquer canal; o vídeo pertence ao canal do chamador)

**Description:** Pré-cadastra o vídeo como `draft` com slug único e abre o upload multipart direto ao storage, sem que a API receba bytes.

**Technical actions:**

1. Adicionar `ChannelsService.findByUserId(userId)` em `src/channels/channels.service.ts` — resolve o canal do usuário autenticado (relação 1:1 de phase-02-auth); a busca de canal fica no módulo dono da entidade (per `phase-03-videos/TD-02`, revisão AMB-3).
2. Criar `src/videos/slug.util.ts` — `generateSlug()` → 11 caracteres base64url a partir de 8 bytes de `crypto.randomBytes` (per `phase-03-videos/TD-08`).
3. Criar `src/videos/dto/initiate-upload.dto.ts` (`title` 1–100; `fileName` não vazio, máx. 255, extensão `.mp4 .m4v .mov .webm .mkv` case-insensitive; `contentType` na allowlist; `sizeBytes` inteiro `1..10737418240`) e `src/videos/dto/initiate-upload-response.dto.ts` (`id`, `slug`, `title`, `processingStatus`, `upload: { partSize, partCount }`, `createdAt`, `updatedAt`) (per `### API Contracts → POST /videos`; `#### Validation Rules — Upload session`; `phase-03-videos/TD-13`; `phase-02-auth/TD-06`).
4. Criar `src/videos/videos.service.ts` — `initiate(userId, dto)` na ordem de `### API Contracts → POST /videos` → Processing order: canal → `id = crypto.randomUUID()` e `originalKey = videos/{id}/original` → `createMultipartUpload(originalKey)` → insert `draft` com `original_key`, `upload_id`, `declared_size_bytes`; em violação única de `slug`, novo slug e retry do insert com os **mesmos** `id`, `original_key` e `upload_id`; `partSize = 67108864`, `partCount = ceil(sizeBytes / partSize)` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03` revisão, `phase-03-videos/TD-08`).
5. Criar `src/videos/videos.controller.ts` com `POST /videos` → `201`, usando `@CurrentUser()`, com `@ApiOperation` / `@ApiResponse` (201, 400, 401) e o envelope de erro (per `openapi-docs-nestjs/TD-01`, revisão); importar `ChannelsModule` e `StorageModule` em `VideosModule` e registrar o controller.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateSlug` | Unit: 11 caracteres no alfabeto base64url; valores distintos entre chamadas | `src/videos/slug.util.spec.ts` |
| `ChannelsService.findByUserId` | Integration: devolve o canal do usuário; `null` para usuário sem canal | `src/channels/channels.service.integration-spec.ts` |
| `VideosService.initiate` | Unit: retry de slug na violação única reutiliza `id`/`original_key`/`upload_id`; cálculo de `partCount` (mock repo + storage) | `src/videos/videos.service.spec.ts` |
| `VideosService.initiate` | Integration (Postgres + MinIO): linha `draft` com `original_key = videos/{id}/original` e `upload_id` de um multipart real | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.4 (exceções), SI-03.5 (`createMultipartUpload`), SI-03.8 (`VideosModule`)

**Acceptance criteria:**

- `POST /videos` com `{ title, fileName: "clip.mp4", contentType: "video/mp4", sizeBytes: 10485760 }` retorna `201` com `processingStatus: "draft"`, `slug` de 11 caracteres e `upload: { partSize: 67108864, partCount: 1 }`.
- `POST /videos` com `sizeBytes: 10737418240` retorna `201` com `partCount: 160`; com `sizeBytes: 10737418241` retorna `400` `VALIDATION_ERROR`.
- `POST /videos` com `contentType: "image/png"` ou `fileName: "clip.avi"` retorna `400` `VALIDATION_ERROR`.
- `POST /videos` sem `Authorization` retorna `401`.
- A resposta nunca contém `original_key`, `upload_id` nem qualquer chave de storage.
- Depois do `201`, a linha do vídeo pertence ao canal do chamador e existe um upload multipart aberto em `original_key`.

---

### SI-03.10 — Endpoint GET /videos/:slug (status do dono)

**Route:** GET /videos/:slug
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (outro canal ou inexistente → 404)

**Description:** Entrega ao dono a leitura de status e metadados do vídeo e estabelece a busca por dono e o mapeamento `VideoResponse` reutilizados pelos demais endpoints.

**Technical actions:**

1. Adicionar `VideosService.findOwnedBySlug(userId, slug)` — busca pelo `slug` com join em `channels` (`channels.user_id = userId`); ausente ou de outro canal → `VideoNotFoundException`, sempre **antes** de qualquer checagem de estado (per `phase-03-videos/TD-10`, revisão AMB-2; `### Authorization Matrix`).
2. Criar `src/videos/dto/video-response.dto.ts` e `toVideoResponse(video)` — campos de `VideoResponse` com as regras de presença: `processingErrorCode` só quando `failed`; metadados (`durationSeconds` … `sizeBytes`) só quando `ready`; `audioCodec` / `bitRate` podem ser `null`; nunca expõe `upload_id` nem as colunas de chave (per `phase-03-videos/TD-11`, revisão AMB-9; `### API Contracts` → Video response shape).
3. Adicionar `GET /videos/:slug` ao `VideosController` → `200` `VideoResponse`, com `@ApiOperation` / `@ApiResponse` (200, 401, 404) (per `openapi-docs-nestjs/TD-01`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `toVideoResponse` | Unit: presença condicional por status (`draft`, `processing`, `ready`, `failed`); ausência de chaves de storage | `src/videos/dto/video-response.dto.spec.ts` |
| `VideosService.findOwnedBySlug` | Integration (Postgres): dono encontra; outro canal e slug inexistente lançam `VideoNotFoundException` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.9 — reutiliza `VideosService`, `VideosController` e vídeos criados via initiate.

**Acceptance criteria:**

- `GET /videos/:slug` pelo dono de um vídeo `draft` retorna `200` com `processingStatus: "draft"` e sem os campos de metadados nem `processingErrorCode`.
- `GET /videos/:slug` pelo dono de um vídeo `ready` retorna `200` com `durationSeconds`, `width`, `height`, `videoCodec`, `audioCodec`, `containerFormat`, `bitRate` e `sizeBytes`.
- `GET /videos/:slug` pelo dono de um vídeo `failed` retorna `200` com `processingErrorCode`.
- `GET /videos/:slug` por usuário de outro canal retorna `404` `VIDEO_NOT_FOUND`, com corpo idêntico ao de um slug inexistente.
- `GET /videos/:slug` sem `Authorization` retorna `401`.

---

### SI-03.11 — Endpoint POST /videos/:slug/upload/part-urls

**Route:** POST /videos/:slug/upload/part-urls
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (outro canal ou inexistente → 404); só enquanto `draft`

**Description:** Emite URLs pré-assinadas de `UploadPart` em lote, re-solicitáveis na retomada, e introduz a regra NoSuchUpload compartilhada pelos endpoints da sessão de upload.

**Technical actions:**

1. Adicionar a `VideosService` o método privado `resolveNoSuchUpload(videoId)` — relê o vídeo; não `draft` → `VideoNotInUploadException`; ainda `draft` → `headObject(original_key)` da linha relida: objeto existe → `VideoNotInUploadException`; ausente → `UploadExpiredException` (vídeo continua `draft`) (per `phase-03-videos/TD-02`, revisões AMB-11, IC-5, IC-6; `### API Contracts` → NoSuchUpload rule).
2. Criar `src/videos/dto/part-urls.dto.ts` — `partNumbers`: array de inteiros não vazio, valores únicos, cada um ≥ 1 (per `#### Validation Rules — Upload session`).
3. Adicionar `VideosService.getPartUrls(userId, slug, partNumbers)` — `findOwnedBySlug` → não `draft` → `VideoNotInUploadException` → algum valor > `partCount` (derivado de `declared_size_bytes`) → `PartNumberOutOfRangeException` → `listParts(original_key, upload_id, { maxParts: 1 })` para confirmar que o upload está vivo (`UploadNotFoundError` → `resolveNoSuchUpload`) → `presignUploadPart` por parte com `expiresIn: 3600` (per `phase-03-videos/TD-02`; `phase-03-videos/TD-04`, revisão AMB-8; `phase-03-videos/TD-03`, revisão).
4. Adicionar `POST /videos/:slug/upload/part-urls` ao `VideosController` → `200` `{ parts: [{ partNumber, url }], expiresAt }`, com `@ApiOperation` / `@ApiResponse` (200, 400, 401, 404, 409, 410).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getPartUrls` / `resolveNoSuchUpload` | Unit: não `draft` → 409; `partNumber` > `partCount` → 400; NoSuchUpload com vídeo relido fora de `draft` → 409; `draft` + objeto presente → 409; `draft` + objeto ausente → 410 (mock repo + storage) | `src/videos/videos.service.spec.ts` |
| `VideosService.getPartUrls` | Integration (Postgres + MinIO): URLs assinadas para `S3_PUBLIC_ENDPOINT`; upload abortado no MinIO → `UploadExpiredException` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.6 (`headObject`), SI-03.10 (`findOwnedBySlug`)

**Acceptance criteria:**

- `POST /videos/:slug/upload/part-urls` com `{ partNumbers: [1] }` sobre vídeo `draft` do dono retorna `200` com uma URL cujo host é o de `S3_PUBLIC_ENDPOINT` e `expiresAt` ~1 h à frente.
- Um `PUT` dos bytes da parte direto ao storage, usando a URL devolvida, é aceito sem que nenhum endpoint da API receba os bytes.
- `POST …/part-urls` com `partNumbers` vazio, duplicado ou com valor acima de `partCount` retorna `400` `VALIDATION_ERROR`.
- `POST …/part-urls` sobre vídeo `processing`, `ready` ou `failed` retorna `409` `VIDEO_NOT_IN_UPLOAD`.
- `POST …/part-urls` sobre vídeo `draft` cujo upload foi abortado no storage retorna `410` `UPLOAD_EXPIRED`, e o vídeo continua `draft`.
- `POST …/part-urls` por outro canal retorna `404` `VIDEO_NOT_FOUND`.

---

### SI-03.12 — Endpoint GET /videos/:slug/upload/parts

**Route:** GET /videos/:slug/upload/parts
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (outro canal ou inexistente → 404); só enquanto `draft`

**Description:** Lista as partes já gravadas no storage para que o cliente retome o upload sem depender de estado local.

**Technical actions:**

1. Adicionar `VideosService.listUploadedParts(userId, slug)` — `findOwnedBySlug` → não `draft` → `VideoNotInUploadException` → `listParts(original_key, upload_id)` paginado até esgotar; `UploadNotFoundError` → `resolveNoSuchUpload` (per `phase-03-videos/TD-02`, revisões AMB-10, AMB-11, IC-6; `phase-03-videos/TD-03`, revisão).
2. Adicionar `GET /videos/:slug/upload/parts` ao `VideosController` → `200` `{ parts: [{ partNumber, etag, size }] }` ordenado por `partNumber`, com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409, 410).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.listUploadedParts` | Integration (Postgres + MinIO): partes enviadas aparecem com `etag`/`size` ordenadas; upload abortado → `UploadExpiredException` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.11 — reutiliza `resolveNoSuchUpload` e o fluxo de envio de partes.

**Acceptance criteria:**

- Depois de enviar as partes 1 e 3 de um upload, `GET /videos/:slug/upload/parts` retorna `200` com exatamente essas duas partes, em ordem, cada uma com `etag` e `size`.
- `GET …/upload/parts` sobre vídeo `draft` sem partes enviadas retorna `200` com `parts: []`.
- `GET …/upload/parts` sobre vídeo fora de `draft` retorna `409` `VIDEO_NOT_IN_UPLOAD`.
- `GET …/upload/parts` sobre vídeo `draft` com upload expirado retorna `410` `UPLOAD_EXPIRED`.
- `GET …/upload/parts` por outro canal retorna `404` `VIDEO_NOT_FOUND`.

---

### SI-03.13 — Endpoint POST /videos/:slug/upload/complete

**Route:** POST /videos/:slug/upload/complete
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (outro canal ou inexistente → 404); só enquanto `draft`

**Description:** Fecha o multipart, valida tamanho real e assinatura do container, e entrega o vídeo ao worker na ordem fixa que arbitra corridas e falhas da fila.

**Technical actions:**

1. Criar `src/videos/container-signature.util.ts` — `matchesAllowedContainer(head: Buffer)`: ISO-BMFF (`ftyp` no offset 4) **ou** Matroska/WebM (magic EBML `1A 45 DF A3` no offset 0), independentemente do `contentType` declarado (per `phase-03-videos/TD-13` + revisão); e `src/videos/dto/complete-upload.dto.ts` — `parts` array não vazio de `{ partNumber: 1–10000, etag: string não vazia }` (per `#### Validation Rules — Upload session`).
2. Adicionar `VideosService.complete(userId, slug, parts)`, passos 1–4 de `### API Contracts → POST /videos/:slug/upload/complete`: `findOwnedBySlug` → não `draft` → `VideoNotInUploadException` → `completeMultipartUpload(original_key, upload_id, parts)` (`InvalidUploadPartsError` → `InvalidUploadPartsException`, vídeo segue `draft`; `UploadNotFoundError` → `resolveNoSuchUpload`) → `headObject(original_key)`: tamanho > 10737418240 ou ≠ `declared_size_bytes` → `INVALID_SIZE` → `getObjectRange(original_key, 0, 4095)` sem assinatura válida → `INVALID_CONTENT` (per `phase-03-videos/TD-02`, revisões IC-3, AMB-10, AMB-11; `phase-03-videos/TD-13`).
3. Caminho de rejeição (passo 5), nesta ordem exata: `rejectFromDraft(id, code, realSize)` → `false` → `VideoNotInUploadException` **sem** delete; `true` → `deleteObject(original_key)` → `InvalidSizeException` / `InvalidContentException` (422) (per `phase-03-videos/TD-11`, revisões IC-2, IC-3; `phase-02-auth/TD-07`).
4. Caminho de aceite (passos 6–7): `startFromDraft(id, realSize)` → `null` → `VideoNotInUploadException`; senão `queue.add(PROCESS_JOB, { videoId, attempt: 1 }, buildProcessJobOptions(videoId, 1))`; falha do `add` → `failFromProcessing(id, 1, 'PROCESSING_ERROR')` → `QueueUnavailableException` (503), objeto mantido em `original_key` (per `phase-03-videos/TD-01`, revisões AMB-13, IC-4; `phase-03-videos/TD-12`, revisão AMB-14); importar `QueueModule` em `VideosModule`.
5. Adicionar `POST /videos/:slug/upload/complete` ao `VideosController` → `202` `VideoResponse` com `processingStatus: 'processing'`, com `@ApiOperation` / `@ApiResponse` (202, 400, 401, 404, 409, 410, 422, 503).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `matchesAllowedContainer` | Unit: assinatura ISO-BMFF e EBML aceitas; PDF, JPEG e buffer < 8 bytes rejeitados; WebM com `contentType: video/mp4` aceito | `src/videos/container-signature.util.spec.ts` |
| `VideosService.complete` | Unit: ramos 409 (não `draft`, perdeu `rejectFromDraft`, perdeu `startFromDraft`), 400 `INVALID_UPLOAD_PARTS`, 422 com ordem update → delete, 503 com compensação e sem delete (mock repo, storage, transições, queue) | `src/videos/videos.service.spec.ts` |
| `VideosService.complete` | Integration (Postgres + MinIO + Redis): aceite enfileira job `{videoId}-1`; `INVALID_SIZE` e `INVALID_CONTENT` deixam `failed` + objeto apagado; dois completes concorrentes → um `processing`, outro `VideoNotInUploadException` (nunca `UploadExpiredException`); Redis indisponível → `failed` + `PROCESSING_ERROR` com objeto preservado | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.7 (fila e contrato do job), SI-03.8 (transições 1, 2 e 4), SI-03.12 (fluxo de partes e `resolveNoSuchUpload`)

**Acceptance criteria:**

- `POST /videos/:slug/upload/complete` com as partes corretas de um MP4 válido retorna `202` com `processingStatus: "processing"`, e existe na fila `video-processing` um job `{videoId}-1` com payload `{ videoId, attempt: 1 }`.
- Complete de um upload cujo tamanho real difere de `sizeBytes` retorna `422` `INVALID_SIZE`; o vídeo fica `failed` com `processingErrorCode: "INVALID_SIZE"`, o objeto em `original_key` deixa de existir e nenhum job é enfileirado.
- Complete de um PDF enviado como `video/mp4` retorna `422` `INVALID_CONTENT`, com o mesmo efeito de estado, objeto e fila.
- Complete com `etag` que não corresponde à parte retorna `400` `INVALID_UPLOAD_PARTS` e o vídeo continua `draft`.
- Um segundo complete, sequencial ou concorrente, sobre o mesmo vídeo retorna `409` `VIDEO_NOT_IN_UPLOAD`, nunca `410`.
- Complete de vídeo `draft` cujo upload expirou e cujo objeto não existe retorna `410` `UPLOAD_EXPIRED` e o vídeo continua `draft`.
- Com o Redis indisponível, complete retorna `503` `QUEUE_UNAVAILABLE`; o vídeo fica `failed` com `PROCESSING_ERROR` e o objeto permanece em `original_key`.
- Complete com `parts` vazio retorna `400` `VALIDATION_ERROR`; por outro canal retorna `404` `VIDEO_NOT_FOUND`.

---

### SI-03.14 — Endpoint POST /videos/:slug/reprocess

**Route:** POST /videos/:slug/reprocess
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (outro canal ou inexistente → 404); só `failed` + `PROCESSING_ERROR`

**Description:** Reenfileira um vídeo que falhou de forma transitória, com idempotência sob concorrência e compensação se a fila falhar.

**Technical actions:**

1. Adicionar `VideosService.reprocess(userId, slug)` — `findOwnedBySlug` → `restartFromFailed(id)` → `null` → `VideoNotReprocessableException`; senão `queue.add(PROCESS_JOB, { videoId, attempt: n }, buildProcessJobOptions(videoId, n))`; falha do `add` → `failFromProcessing(id, n, 'PROCESSING_ERROR')` (contador **não** revertido) → `QueueUnavailableException` (per `phase-03-videos/TD-12`, revisões AMB-12, AMB-13, AMB-14; `phase-03-videos/TD-11`, revisão IC-2).
2. Adicionar `POST /videos/:slug/reprocess` ao `VideosController` (sem corpo) → `202` `VideoResponse` com `processingStatus: 'processing'`, com `@ApiOperation` / `@ApiResponse` (202, 401, 404, 409, 503).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.reprocess` | Unit: 409 quando `restartFromFailed` devolve `null`; 503 com compensação usando o `n` devolvido (mock repo, transições, queue) | `src/videos/videos.service.spec.ts` |
| `VideosService.reprocess` | Integration (Postgres + Redis): job `{videoId}-{n}` enfileirado mesmo com o job antigo retido; reprocess concorrente → um vence; Redis indisponível → volta a `failed` + `PROCESSING_ERROR` com `processing_attempt` mantido | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.13 — reutiliza produtor da fila, transições e o caminho que leva a `failed` + `PROCESSING_ERROR`.

**Acceptance criteria:**

- `POST /videos/:slug/reprocess` sobre vídeo `failed` com `PROCESSING_ERROR` e `processing_attempt = 1` retorna `202` com `processingStatus: "processing"` e sem `processingErrorCode`, e enfileira o job `{videoId}-2`.
- `POST …/reprocess` sobre vídeo `draft`, `processing`, `ready` ou `failed` com `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT` ou `NO_VIDEO_STREAM` retorna `409` `VIDEO_NOT_REPROCESSABLE` sem alterar o vídeo.
- Duas chamadas concorrentes de `POST …/reprocess` resultam em um `202` e um `409` `VIDEO_NOT_REPROCESSABLE`, com um único job novo.
- Com o Redis indisponível, `POST …/reprocess` retorna `503` `QUEUE_UNAVAILABLE`; o vídeo volta a `failed` com `PROCESSING_ERROR`, e o reprocess seguinte usa `jobId` `{videoId}-{n + 1}`.
- `POST …/reprocess` por outro canal retorna `404` `VIDEO_NOT_FOUND`.

---

### SI-03.15 — Endpoint GET /videos/:slug/playback

**Route:** GET /videos/:slug/playback
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (outro canal ou inexistente → 404); só quando `ready`

**Description:** Devolve ao dono uma URL pré-assinada de curta duração do `playback.mp4`, que o storage serve por `Range` para streaming sem download completo.

**Technical actions:**

1. Adicionar `VideosService.getPlaybackUrl(userId, slug)` — `findOwnedBySlug` → não `ready` → `VideoNotReadyException` → `presignDeliveryGet(playback_key)` (chave lida da linha, sem `ResponseContentType`) (per `phase-03-videos/TD-09`; `phase-03-videos/TD-10`, revisões AMB-2, iteração 9; `phase-03-videos/TD-03`, revisão).
2. Criar `src/videos/dto/delivery-url-response.dto.ts` (`url`, `expiresAt`) e adicionar `GET /videos/:slug/playback` ao `VideosController` → `200` `DeliveryUrlResponse`, com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409) documentando a regra "re-request on 403" para o player.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getPlaybackUrl` | Unit: vídeo não `ready` → `VideoNotReadyException`; chave assinada é a `playback_key` da linha (mock repo + storage) | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.6 (`presignDeliveryGet`), SI-03.10 (`findOwnedBySlug`)

**Acceptance criteria:**

- `GET /videos/:slug/playback` sobre vídeo `ready` do dono retorna `200` com `url` no host de `S3_PUBLIC_ENDPOINT` e `expiresAt` 1 h à frente (TTL default).
- Um GET com header `Range: bytes=0-1023` na `url` devolvida retorna `206 Partial Content` com `Content-Type: video/mp4`.
- `GET …/playback` sobre vídeo `draft`, `processing` ou `failed` do dono retorna `409` `VIDEO_NOT_READY`.
- `GET …/playback` por outro canal retorna `404` `VIDEO_NOT_FOUND`; sem `Authorization` retorna `401`.

---

### SI-03.16 — Endpoint GET /videos/:slug/download

**Route:** GET /videos/:slug/download
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (outro canal ou inexistente → 404); só quando `ready`

**Description:** Devolve ao dono uma URL pré-assinada de download do `playback.mp4` normalizado, nomeado pelo slug, e fecha a superfície HTTP da fase regenerando o OpenAPI exportado.

**Technical actions:**

1. Adicionar `VideosService.getDownloadUrl(userId, slug)` — mesmo fluxo de `getPlaybackUrl`, com `presignDeliveryGet(playback_key, { contentDisposition: 'attachment; filename="{slug}.mp4"' })`; o `original_key` nunca é servido (per `phase-03-videos/TD-10`, revisões AMB-2, iteração 9; `phase-03-videos/TD-08`).
2. Adicionar `GET /videos/:slug/download` ao `VideosController` → `200` `DeliveryUrlResponse`, com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409).
3. Regenerar o `openapi.json` commitado com `npm run openapi:export`, cobrindo os oito endpoints de `/videos` (per `openapi-docs-nestjs/TD-02`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getDownloadUrl` | Unit: vídeo não `ready` → `VideoNotReadyException`; `contentDisposition` usa o slug, não o título (mock repo + storage) | `src/videos/videos.service.spec.ts` |
| `openapi.json` | Integration: o arquivo exportado está em sincronia com o documento gerado | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.15 — reutiliza `DeliveryUrlResponse` e o fluxo de entrega; SI-03.9 a SI-03.14 precisam estar prontos para o export final.

**Acceptance criteria:**

- `GET /videos/:slug/download` sobre vídeo `ready` do dono retorna `200`, e um GET na `url` devolvida responde com `Content-Disposition: attachment; filename="{slug}.mp4"` e o conteúdo do `playback.mp4`.
- `GET …/download` sobre vídeo não `ready` retorna `409` `VIDEO_NOT_READY`; por outro canal retorna `404` `VIDEO_NOT_FOUND`.
- O `openapi.json` commitado descreve os oito endpoints de `/videos` com seus status de erro e o envelope `{ statusCode, error, message }`.

---

### SI-03.17 — Implementar FfmpegService (probe, thumbnail, playback) com fixtures de vídeo

**Description:** Encapsula as três invocações de ffprobe/ffmpeg do pipeline sobre URL HTTP com `Range`, com fixtures sintéticas commitadas que tornam o comportamento reprodutível.

**Technical actions:**

1. Criar `nestjs-project/test/fixtures/video/generate.sh` (gera com `testsrc2` + `sine`, 2 s, 320×180) e commitar as saídas, total < 1 MB: `h264-aac.mp4` (não-faststart), `vp9-opus.webm`, `audio-only.m4a`, `image.jpg`, `not-video.pdf`, `truncated.mp4` (per `phase-03-videos/TD-14` (2)).
2. Criar `src/worker/media/ffmpeg.service.ts` — `probe(url)` via `execFile` **assíncrono** de `ffprobe -print_format json -show_format -show_streams` → `ProbeResult` (`formatName`, `durationSeconds`, `bitRate`, stream de vídeo `codec`/`width`/`height`, codec de áudio ou `null`); saída não-zero vira `ProbeFailedError` (per `phase-03-videos/TD-07`).
3. Criar `src/worker/media/probe-acceptance.ts` — `classifyProbe(result)` → `ok` | `UNSUPPORTED_FORMAT` (`format_name` ∉ {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`}) | `NO_VIDEO_STREAM` (sem stream de vídeo ou `duration ≤ 0`) (per `phase-03-videos/TD-13`; `### Error Catalog → Persisted processing_error_code values`).
4. Adicionar `extractThumbnail(url, durationSeconds, outPath)` — `-ss {0.1 × duration}` antes de `-i` (primeiro frame quando `duration < 1 s`), um frame JPEG, largura máx. 1280 px mantendo proporção e sem upscale (per `phase-03-videos/TD-07`, revisão thumbnail).
5. Adicionar `buildPlayback(url, probe, outPath)` — vídeo `h264` e áudio `aac` ou ausente → remux `-c copy -movflags +faststart`; senão transcode `-c:v libx264 -preset veryfast -crf 23 -c:a aac -b:a 128k -movflags +faststart`; sem áudio continua sem áudio (per `phase-03-videos/TD-09` + revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `classifyProbe` | Unit: `ok`, `UNSUPPORTED_FORMAT` e `NO_VIDEO_STREAM` (incl. `duration = 0`) | `src/worker/media/probe-acceptance.spec.ts` |
| `FfmpegService` | Integration (ffmpeg real + fixtures servidas por URL interna do MinIO): probe de `h264-aac.mp4` (duração ±0,1 s, 320×180); `audio-only.m4a` → sem vídeo; `truncated.mp4` → `ProbeFailedError`; thumbnail é JPEG decodificável ≤ 1280 px; playback de `h264-aac.mp4` (remux) e `vp9-opus.webm` (transcode) gera MP4 h264 com `moov` antes de `mdat` | `src/worker/media/ffmpeg.service.integration-spec.ts` |

**Dependencies:** SI-03.1 (ffmpeg na imagem), SI-03.6 (`presignInternalGet` para servir as fixtures)

**Acceptance criteria:**

- O probe de `h264-aac.mp4` reporta duração 2 s ±0,1, `320×180`, vídeo `h264` e áudio `aac`.
- `audio-only.m4a` é classificado como `NO_VIDEO_STREAM`; `truncated.mp4` faz o ffprobe falhar.
- O thumbnail gerado de qualquer fixture de vídeo é um JPEG decodificável com largura ≤ 1280 px e, para 320×180, sem upscale.
- O `playback.mp4` gerado a partir de `vp9-opus.webm` tem vídeo `h264`, áudio `aac` e o átomo `moov` antes do `mdat` (faststart).
- Nenhuma invocação lê a entrada via `pipe:0`; a entrada é sempre a URL HTTP.

---

### SI-03.18 — Implementar VideoProcessor (pipeline do job process)

**Description:** Consome o job `process` e executa o pipeline do worker — guarda de tentativa, scratch por job, extração, upload das saídas e transição final condicional — idempotente sob entrega at-least-once.

**Technical actions:**

1. Criar `src/worker/scratch-dir.ts` — `createJobScratchDir(videoId, attempt)` → `{WORKER_SCRATCH_DIR}/{videoId}-{attempt}/`, `removeJobScratchDir` (usado em `finally`) e `wipeScratchRoot()` para o boot (per `phase-03-videos/TD-15`, revisão AMB-15).
2. Criar `src/worker/video.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE, { maxStalledCount: 1 })` estendendo `WorkerHost`; `process(job)` passos 1–5 de `### Events/Messages → Consumer pipeline`: guarda de início (relê o vídeo; não `processing` ou `processing_attempt ≠ job.data.attempt` → log e retorno com sucesso, sem escrever nada) → scratch dir → `headObject(original_key)` → `presignInternalGet(original_key)` + `probe` → `classifyProbe` (per `phase-03-videos/TD-15`, revisões AMB-14, AMB-15; `phase-03-videos/TD-07`; `phase-03-videos/TD-13`).
3. Caminho permanente (`ProbeFailedError` sobre objeto legível, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`): `failFromProcessing(id, n, code)` → se aplicou, `deleteObject(original_key)` → `throw new UnrecoverableError(code)`; 0 linhas → log e retorno sem erro (per `phase-03-videos/TD-13`; `phase-03-videos/TD-15`, revisão AMB-14).
4. Caminho de sucesso (passos 6–9): `extractThumbnail` + `buildPlayback` no scratch → `uploadFile` para `videos/{videoId}/thumbnail.jpg` (`image/jpeg`) e `videos/{videoId}/playback.mp4` (`video/mp4`) → `markReady(id, n, metadata do probe do original, { playbackKey, thumbnailKey })` com as mesmas chaves enviadas; 0 linhas → descarta, log, retorno sem erro (per `phase-03-videos/TD-15`; `phase-03-videos/TD-03`, revisão; `phase-03-videos/TD-11`, revisão AMB-4).
5. Falha transitória (qualquer outro erro): na última tentativa (`job.attemptsMade + 1 === job.opts.attempts`) aplica `failFromProcessing(id, n, 'PROCESSING_ERROR')` antes de relançar; `@OnWorkerEvent('stalled')` registra em log (per `phase-03-videos/TD-12`; `phase-03-videos/TD-15`, revisão AMB-15).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit: guarda de início (status e `attempt`) não toca storage nem scratch; permanente → `UnrecoverableError` após transição + delete; 0 linhas não deleta nem lança; transitório só grava `PROCESSING_ERROR` na última tentativa; scratch removido em `finally` (mock storage, ffmpeg, transições) | `src/worker/video.processor.spec.ts` |
| `VideoProcessor` | Integration (Postgres + MinIO + ffmpeg real, chamando `process(job)` direto): `h264-aac.mp4` → `ready` com metadados e chaves, objetos com `Content-Type` corretos; `audio-only.m4a` → `failed` `NO_VIDEO_STREAM` e original apagado; job com `attempt` antigo não escreve nada | `src/worker/video.processor.integration-spec.ts` |
| `scratch-dir` | Integration (filesystem real): diretório por `{videoId}-{n}`; jobs `n` e `n + 1` não compartilham arquivos; `wipeScratchRoot` esvazia a raiz | `src/worker/scratch-dir.integration-spec.ts` |

**Dependencies:** SI-03.7 (contrato do job), SI-03.8 (transições 3 e 4), SI-03.17 (`FfmpegService`, `classifyProbe`)

**Acceptance criteria:**

- Processar `{ videoId, attempt: 1 }` de um vídeo `processing` com MP4 válido leva o vídeo a `ready` com `duration_seconds`, `width`, `height`, `video_codec`, `audio_codec`, `container_format`, `bit_rate`, `playback_key = videos/{id}/playback.mp4` e `thumbnail_key = videos/{id}/thumbnail.jpg`.
- Depois do `ready`, os objetos `playback.mp4` (`video/mp4`) e `thumbnail.jpg` (`image/jpeg`) existem no bucket.
- Processar um original só com áudio leva o vídeo a `failed` com `NO_VIDEO_STREAM`, apaga o objeto em `original_key` e encerra o job sem novas tentativas.
- Processar um job cujo `attempt` difere de `processing_attempt`, ou cujo vídeo não está `processing`, termina com sucesso sem alterar a linha, o storage ou o scratch.
- Uma falha transitória na terceira tentativa deixa o vídeo `failed` com `PROCESSING_ERROR`; nas tentativas 1 e 2 o vídeo continua `processing`.
- Ao fim de qualquer job, o diretório `{WORKER_SCRATCH_DIR}/{videoId}-{n}/` não existe mais.

---

### SI-03.19 — Criar entrypoint e container do worker e provar o pipeline completo

**Description:** Dá ao worker bootstrap e container Compose próprios (mesmo codebase, CPU isolada da API) e prova de ponta a ponta upload → processamento → streaming.

**Technical actions:**

1. Criar `src/worker/worker.module.ts` — `ConfigModule` (mesmos `load` + `envValidationSchema`), `TypeOrmModule.forRootAsync` (mesmo `databaseConfig`), `VideosModule` (transições + repositório), `StorageModule`, `QueueModule` e os providers `VideoProcessor` e `FfmpegService`. O `VideoProcessor` é registrado **somente** aqui, nunca no `AppModule` (per `phase-03-videos/TD-06`; `library-refs.md` § `@nestjs/bullmq`).
2. Criar `src/worker.ts` — `NestFactory.createApplicationContext(WorkerModule)`, `wipeScratchRoot()` antes de começar a consumir, `enableShutdownHooks()` (per `phase-03-videos/TD-15`, revisão AMB-15).
3. Adicionar ao `compose.yaml` o serviço `video-worker`: build de `Dockerfile.dev` (com ffmpeg), comando que executa o entrypoint do worker, volume nomeado de scratch montado em `WORKER_SCRATCH_DIR`, `depends_on` de `db`, `redis` e `minio` (per `phase-03-videos/TD-06`; `phase-03-videos/TD-15`).
4. Criar `test/video-pipeline.e2e-spec.ts` — `AppModule` (com o setup global de `main.ts`) + `WorkerModule` no mesmo processo, bucket de teste e `prefix` BullMQ únicos; um caminho feliz (initiate → PUT single-part de `h264-aac.mp4` via helper de `Host` → complete → poll de `GET /videos/:slug` até `ready` → `Range` na URL de playback → `206`) e uma rejeição de TD-13 (`not-video.pdf` → complete `422` `INVALID_CONTENT`) (per `phase-03-videos/TD-14` (4), revisão IC-1; `phase-03-videos/TD-02`, revisão AMB-5; `phase-03-videos/TD-10`, revisão AMB-2).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilation test; `AppModule` não registra `VideoProcessor` | `src/worker/worker.module.spec.ts` |
| Pipeline API + worker | E2E: caminho feliz até `206 Partial Content` e rejeição `INVALID_CONTENT` | `test/video-pipeline.e2e-spec.ts` |

**Dependencies:** SI-03.13 (complete e produtor), SI-03.15 (playback), SI-03.18 (`VideoProcessor`)

**Acceptance criteria:**

- `docker compose up` sobe o serviço `video-worker`, que limpa o volume de scratch no boot e passa a consumir a fila `video-processing`.
- O processo da API não consome jobs: com o `video-worker` parado, um vídeo completado permanece `processing` com o job em espera na fila.
- Um MP4 enviado em uma única parte direto ao storage, seguido de complete, chega a `ready` sem que nenhum endpoint da API receba os bytes, e `GET /videos/:slug` passa a expor os metadados extraídos.
- Para esse vídeo, um GET com `Range` na URL de `GET /videos/:slug/playback` retorna `206 Partial Content`.
- Um PDF enviado como `video/mp4` é rejeitado no complete com `422` `INVALID_CONTENT` e nunca chega ao worker.

---

## Technical Specifications

### Data Model

#### Video

Table `videos`. Owned by `VideosModule`; the entity class and the `processing_status` enum are shared byte-for-byte by the API and the worker entrypoint (per `phase-03-videos/TD-06`).

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, **application-generated** (no DB default — `@PrimaryColumn('uuid')`, not `@PrimaryGeneratedColumn`) | Internal identifier; used in storage keys (per `phase-03-videos/TD-03`), never in public URLs. Generated by the service with `crypto.randomUUID()` **before** `CreateMultipartUpload` and the insert, because `original_key` (NOT NULL) embeds it; the **same** UUID is kept when the insert is retried after a slug collision (per `phase-03-videos/TD-03`, revision; `phase-03-videos/TD-08`) |
| slug | varchar(11) | unique, not null | Random 11-char base64url public identifier, generated when the draft row is created; insert retried with a new slug on unique violation (per `phase-03-videos/TD-08`) |
| title | varchar(100) | not null | 1–100 characters (per `phase-03-videos/TD-02`, revision AMB-3) |
| channel_id | uuid | FK → `channels.id`, not null | Owner, resolved from the authenticated user (1:1 User → Channel from phase-02-auth) (per `phase-03-videos/TD-02`, revision AMB-3) |
| processing_status | enum `video_processing_status` | not null, default `'draft'`, values: `'draft'`, `'processing'`, `'ready'`, `'failed'` | File lifecycle, orthogonal to the publication concept of phase 04 (per `phase-03-videos/TD-11`) |
| processing_error_code | varchar | nullable | Set **only** when `processing_status = 'failed'`; cleared (`NULL`) on every transition to `'processing'`. Closed set: `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`, `PROCESSING_ERROR` (per `phase-03-videos/TD-11`, revisions AMB-7 and IC-3) |
| processing_attempt | integer | not null, default `0` | Incremented in the same conditional update that moves the video to `'processing'` (complete → `1`; each reprocess → `n + 1`); never reverted by enqueue compensation (per `phase-03-videos/TD-12`, revision AMB-14) |
| upload_id | varchar | not null | S3 multipart `UploadId` from `CreateMultipartUpload`, used by part URLs, `ListParts` and `CompleteMultipartUpload` (per `phase-03-videos/TD-02`, revision AMB-10) |
| original_key | varchar | not null | Storage key of the uploaded file, written when the draft row is created: `videos/{videoUuid}/original`. Read by the API (part presign, `CompleteMultipartUpload`, `HeadObject`, signature read, IC-6 probe, delete) and by the worker (ffprobe/ffmpeg input) — never re-derived from the UUID in code (per `phase-03-videos/TD-03`, revision) |
| playback_key | varchar | nullable | Storage key of the normalized `playback.mp4`: `videos/{videoUuid}/playback.mp4`. `NULL` until `ready`; written by the worker **in the same conditional update** of transition 3 (`processing → ready`). Read by playback and download delivery (per `phase-03-videos/TD-03`, revision; `phase-03-videos/TD-10`) |
| thumbnail_key | varchar | nullable | Storage key of the thumbnail: `videos/{videoUuid}/thumbnail.jpg`. `NULL` until `ready`; written by the worker in the same conditional update of transition 3 (per `phase-03-videos/TD-03`, revision) |
| declared_size_bytes | bigint | not null | `sizeBytes` declared at initiate (1 to 10,737,418,240); compared against the real size at complete (per `phase-03-videos/TD-02`, revision IC-3) |
| size_bytes | bigint | nullable | **Real** size read by `HeadObject` at complete (per `phase-03-videos/TD-02`, revision IC-3; `phase-03-videos/TD-11`, revision AMB-4) |
| duration_seconds | decimal(10,3) | nullable | Set by the worker on `→ ready` (per `phase-03-videos/TD-11`, revision AMB-4) |
| width | integer | nullable | Set by the worker on `→ ready` |
| height | integer | nullable | Set by the worker on `→ ready` |
| video_codec | varchar | nullable | Codec of the **uploaded** file's video stream (ffprobe `codec_name`); set on `→ ready` |
| audio_codec | varchar | nullable | Uploaded file's audio codec; stays `NULL` for files without an audio stream |
| container_format | varchar | nullable | ffprobe `format_name`; set on `→ ready` |
| bit_rate | bigint | nullable | ffprobe `format.bit_rate`; `NULL` when ffprobe does not report it |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** Video → Channel (many-to-one via `channel_id`). The inverse `Channel → Video` side is not required in this phase.
**Indexes:** `(slug)` — unique; `(channel_id)` — FK lookup.
**Bigint/decimal mapping:** `declared_size_bytes`, `size_bytes`, `bit_rate` and `duration_seconds` come back from `pg` as strings; the entity declares column transformers to `number` (values ≤ 10 GiB and realistic bit rates are below `Number.MAX_SAFE_INTEGER`).
**Key columns are not part of the API surface:** `original_key`, `playback_key`, `thumbnail_key` and `upload_id` are never returned by any endpoint (bucket layout stays private per `phase-03-videos/TD-03`).

**State machine (`processing_status`)** (per `phase-03-videos/TD-11`, revision IC-2 + IC-3; every transition is a conditional `UPDATE ... WHERE` on the source state — 0 rows affected means another actor won the race):

| # | Transition | Trigger | Guard in the `WHERE` clause | Side effects |
|---|------------|---------|-----------------------------|--------------|
| 1 | `draft → processing` | Complete accepted (size + signature valid) | `processing_status = 'draft'` | `size_bytes` = real size, `processing_attempt = processing_attempt + 1` (= 1), `processing_error_code = NULL`; then job enqueued |
| 2 | `draft → failed` | Complete rejected: `INVALID_SIZE` (per `phase-03-videos/TD-02`) or `INVALID_CONTENT` (per `phase-03-videos/TD-13`) | `processing_status = 'draft'` | `processing_error_code` = the code, `size_bytes` = real size; **then** the object at `original_key` is deleted; **then** 422; no job |
| 3 | `processing → ready` | Worker finished | `processing_status = 'processing' AND processing_attempt = n` | Metadata columns **and** `playback_key` + `thumbnail_key` written in the same update — a ghost/stale job (0 rows) can never set them (per `phase-03-videos/TD-03`, revision; `phase-03-videos/TD-15`, revision AMB-14) |
| 4 | `processing → failed` | Worker permanent ffprobe rejection (`UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`), transient attempts exhausted (`PROCESSING_ERROR`), or enqueue compensation (`PROCESSING_ERROR`) | `processing_status = 'processing' AND processing_attempt = n` (worker and compensation alike) | `processing_error_code` set; `playback_key` / `thumbnail_key` stay `NULL` |
| 5 | `failed → processing` | Reprocess endpoint | `processing_status = 'failed' AND processing_error_code = 'PROCESSING_ERROR'` | `processing_error_code = NULL`, `processing_attempt = processing_attempt + 1`; then job enqueued |

Any other transition is invalid.

#### Object storage layout

Not a database entity — listed here because the keys are part of the persistent data contract (per `phase-03-videos/TD-03`). Single private bucket (`S3_BUCKET`), prefix `videos/{videoUuid}/`; every read goes through a presigned GET. The key values are **persisted** in the `videos` row (revision of `phase-03-videos/TD-03`); the code builds each key string exactly once — at the moment the column is written — and every later reader takes it from the column.

| Key (value format) | Column | Column written by | Object written by | Content-Type | Lifetime |
|--------------------|--------|-------------------|-------------------|--------------|----------|
| `videos/{videoUuid}/original` | `original_key` | API, on draft insert (initiate) | Client, via presigned multipart parts (per `phase-03-videos/TD-02`) | as uploaded | Deleted on complete-time rejection (transition 2) and on worker permanent rejection (`UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`) (per `phase-03-videos/TD-13`); otherwise retained. The column keeps its value (NOT NULL) after the object is deleted |
| `videos/{videoUuid}/playback.mp4` | `playback_key` | Worker, in transition 3 | Worker, via `@aws-sdk/lib-storage` `Upload` (per `phase-03-videos/TD-15`) | `video/mp4` | Overwritten on retry (deterministic key) |
| `videos/{videoUuid}/thumbnail.jpg` | `thumbnail_key` | Worker, in transition 3 | Worker, via `@aws-sdk/lib-storage` `Upload` (per `phase-03-videos/TD-15`) | `image/jpeg` | Overwritten on retry (deterministic key) |

The worker uploads outputs **before** transition 3, so it computes the deterministic `playback.mp4` / `thumbnail.jpg` key strings from the video UUID at upload time and then persists those same strings in transition 3 — the column is the source of truth for every reader after `ready`.

Incomplete multipart uploads expire after 2 days: production S3 via an `AbortIncompleteMultipartUpload` lifecycle rule owned by infrastructure (documented in `CLAUDE.md`/README, never applied by the app); local MinIO via `MINIO_API_STALE_UPLOADS_EXPIRY=48h` on the Compose service (per `phase-03-videos/TD-12`).

### API Contracts

All endpoints live under `VideosController` and require `Authorization: Bearer <access_token>` (global `JwtAuthGuard` from phase-02-auth). `:slug` is the public identifier from `phase-03-videos/TD-08`. Every non-owner or missing video resolves to `404 VIDEO_NOT_FOUND` **before** any state check, so existence is never revealed (per `phase-03-videos/TD-10`, revision AMB-2). Error bodies follow the phase-02-auth envelope `{ statusCode, error, message }` (per `phase-02-auth/TD-07`). No endpoint receives video bytes (per `phase-03-videos/TD-02`, revision AMB-5). Every storage operation on an existing video uses the key **read from the row** (`original_key`, `playback_key`) — never a key rebuilt from `id` (per `phase-03-videos/TD-03`, revision).

**Video response shape (`VideoResponse`)** — returned by `GET /videos/:slug`, `POST /videos/:slug/upload/complete` and `POST /videos/:slug/reprocess` (per `phase-03-videos/TD-11`, revision AMB-9):
- id: string (uuid)
- slug: string
- title: string
- processingStatus: `'draft' | 'processing' | 'ready' | 'failed'`
- processingErrorCode: string — present only when `processingStatus = 'failed'`
- durationSeconds: number — present only when `ready`
- width: number — present only when `ready`
- height: number — present only when `ready`
- videoCodec: string — present only when `ready`
- audioCodec: string | null — present only when `ready` (`null` when the file has no audio)
- containerFormat: string — present only when `ready`
- bitRate: number | null — present only when `ready`
- sizeBytes: number — present only when `ready`
- createdAt: string (ISO-8601)
- updatedAt: string (ISO-8601)

Storage keys (`original_key`, `playback_key`, `thumbnail_key`) and `upload_id` are never exposed.

**Delivery URL shape (`DeliveryUrlResponse`)** — returned by the playback and download endpoints (per `phase-03-videos/TD-10`):
- url: string — presigned GET signed with the **public** presigner (`S3_PUBLIC_ENDPOINT`, per `phase-03-videos/TD-04`)
- expiresAt: string (ISO-8601) — now + delivery TTL (default 3600 s, env-configurable)

---

#### POST /videos (SI-NN.X)

Initiate: pre-registers the video as `draft` and opens the multipart upload (per `phase-03-videos/TD-02`, revision AMB-3; `phase-03-videos/TD-13`).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- title: string, required — 1–100 characters
- fileName: string, required — non-empty, max 255 characters, extension (case-insensitive) in `.mp4 .m4v .mov .webm .mkv`
- contentType: string, required — one of `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`
- sizeBytes: integer, required — `1 ≤ sizeBytes ≤ 10737418240` (10 GiB)

**Processing order:**
1. Resolve the caller's channel (`JwtPayload.sub` → channel).
2. `id = crypto.randomUUID()` in the application; `originalKey = videos/{id}/original` (per `phase-03-videos/TD-03`, revision).
3. `CreateMultipartUpload` on `originalKey` → `upload_id`.
4. Insert the `draft` row with `id`, `original_key = originalKey`, `upload_id`, `declared_size_bytes = sizeBytes`, `playback_key = NULL`, `thumbnail_key = NULL` and a fresh slug. On unique violation of `slug`, generate a new slug and retry the insert **with the same `id`, `original_key` and `upload_id`** (per `phase-03-videos/TD-08`).

**Response 201:**
- id: string (uuid)
- slug: string
- title: string
- processingStatus: `'draft'`
- upload: object
  - partSize: number — always `67108864` (64 MiB)
  - partCount: number — `ceil(sizeBytes / partSize)` (≤ 160 for 10 GiB)
- createdAt: string (ISO-8601)
- updatedAt: string (ISO-8601)

**Error responses:**
- 400 VALIDATION_ERROR: body fails validation (includes `sizeBytes = 10737418241`, disallowed `contentType` or extension)
- 401: access token missing or invalid

---

#### POST /videos/:slug/upload/part-urls (SI-NN.X)

Issues presigned `UploadPart` URLs for a batch of parts; re-requestable on resume (per `phase-03-videos/TD-02`).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- partNumbers: integer[], required — non-empty, unique values, each `1 ≤ partNumber ≤ partCount` of the video (derived from `declared_size_bytes`)

**Processing order:** load video (404 if not owner) → not `draft` → 409 `VIDEO_NOT_IN_UPLOAD` → `ListParts` (`MaxParts: 1`) on `original_key` + `upload_id` to confirm the upload is still alive (presigning is offline, so this is the call that surfaces `NoSuchUpload`) → sign one `UploadPartCommand` (`Key: original_key`, `UploadId: upload_id`) per part with the public presigner, `expiresIn: 3600`.

**Response 200:**
- parts: array of `{ partNumber: number, url: string }`
- expiresAt: string (ISO-8601)

**Error responses:**
- 400 VALIDATION_ERROR: empty/duplicated `partNumbers` or a value outside `1..partCount`
- 401: access token missing or invalid
- 404 VIDEO_NOT_FOUND: video missing or owned by another channel
- 409 VIDEO_NOT_IN_UPLOAD: video is not `draft`, or `NoSuchUpload` resolved as "consumed" (see NoSuchUpload rule below)
- 410 UPLOAD_EXPIRED: `NoSuchUpload` resolved as "expired"; video stays `draft`

---

#### GET /videos/:slug/upload/parts (SI-NN.X)

Lists parts already stored, so the client can resume without local state (per `phase-03-videos/TD-02`, revision AMB-10). Calls `ListParts` on `original_key` + `upload_id`, paginating internally until exhausted.

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- parts: array of `{ partNumber: number, etag: string, size: number }` — ordered by `partNumber`

**Error responses:**
- 401: access token missing or invalid
- 404 VIDEO_NOT_FOUND: video missing or owned by another channel
- 409 VIDEO_NOT_IN_UPLOAD: video is not `draft`, or `NoSuchUpload` resolved as "consumed"
- 410 UPLOAD_EXPIRED: `NoSuchUpload` resolved as "expired"; video stays `draft`

---

#### POST /videos/:slug/upload/complete (SI-NN.X)

Finishes the multipart upload, validates size and container signature, and hands the video to the worker (per `phase-03-videos/TD-02`, revisions IC-3, AMB-10, AMB-11, IC-5, IC-6; `phase-03-videos/TD-13`; `phase-03-videos/TD-01`, revisions AMB-13, IC-4; `phase-03-videos/TD-12`, revision AMB-14; `phase-03-videos/TD-03`, revision).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- parts: array, required — non-empty; each item `{ partNumber: integer (1–10000), etag: string (non-empty) }`

**Processing order (fixed):**
1. Load video (404 if not owner); not `draft` → 409 `VIDEO_NOT_IN_UPLOAD`.
2. `CompleteMultipartUpload` (`Key: original_key`, `UploadId: upload_id`) with `parts` → `InvalidPart` / `InvalidPartOrder` → 400 `INVALID_UPLOAD_PARTS` (video stays `draft`); `NoSuchUpload` → NoSuchUpload rule.
3. `HeadObject` on `original_key` → real size `> 10737418240` **or** `≠ declared_size_bytes` → rejection with `INVALID_SIZE`.
4. Ranged `GetObject` on `original_key` (`bytes=0-4095`) → the first 4 KB must match **any** allowed container signature — ISO-BMFF (`ftyp` box at offset 4) or Matroska/WebM (EBML magic `1A 45 DF A3` at offset 0) — regardless of the declared `contentType` (per `phase-03-videos/TD-13`, revision) → otherwise rejection with `INVALID_CONTENT`.
5. **Rejection path (steps 3–4)**, in this exact order: (a) conditional update transition 2 `draft → failed` (`WHERE processing_status = 'draft'`) with the code and `size_bytes`; 0 rows → 409 `VIDEO_NOT_IN_UPLOAD` and **no** delete (the concurrent winner owns the object); (b) `DeleteObject` on `original_key`; (c) respond 422 with the code. Updating before deleting guarantees that a concurrent complete hitting `NoSuchUpload` re-reads the video as `failed` and answers 409 — it can never see `draft` with the object already gone and answer 410.
6. Conditional update transition 1 `draft → processing` (`size_bytes`, `processing_attempt = processing_attempt + 1` = 1, `processing_error_code = NULL`); 0 rows → 409 `VIDEO_NOT_IN_UPLOAD`.
7. `queue.add` of job `process` with `jobId` `{videoId}-1` (see `### Events/Messages`). On failure: compensating conditional update `processing → failed` with `processing_error_code = 'PROCESSING_ERROR'` (guard `processing_status = 'processing' AND processing_attempt = 1`) → 503 `QUEUE_UNAVAILABLE`. The assembled object stays at `original_key`; recovery is via `POST /videos/:slug/reprocess`.

**NoSuchUpload rule** (shared by part-urls, list-parts and complete — per `phase-03-videos/TD-02`, revisions IC-5 and IC-6): on `NoSuchUpload`, re-read the video. Not `draft` → 409 `VIDEO_NOT_IN_UPLOAD`. Still `draft` → `HeadObject` on the re-read row's `original_key`: object exists (a concurrent complete assembled it and has not applied its conditional update yet) → 409 `VIDEO_NOT_IN_UPLOAD`; object absent → 410 `UPLOAD_EXPIRED`, video stays `draft`.

**Response 202:** `VideoResponse` with `processingStatus: 'processing'`.

**Error responses:**
- 400 VALIDATION_ERROR: `parts` missing, empty or malformed
- 400 INVALID_UPLOAD_PARTS: S3 rejected `parts[]` (`InvalidPart` / `InvalidPartOrder`); video stays `draft`
- 401: access token missing or invalid
- 404 VIDEO_NOT_FOUND: video missing or owned by another channel
- 409 VIDEO_NOT_IN_UPLOAD: video not `draft`, lost the conditional update race, or `NoSuchUpload` resolved as "consumed"
- 410 UPLOAD_EXPIRED: `NoSuchUpload` resolved as "expired"; video stays `draft`
- 422 INVALID_SIZE: real size > 10 GiB or ≠ declared `sizeBytes`; video → `failed`, then object deleted
- 422 INVALID_CONTENT: container signature not in the allowlist; video → `failed`, then object deleted
- 503 QUEUE_UNAVAILABLE: job enqueue failed; video → `failed` + `PROCESSING_ERROR` (reprocessable)

---

#### GET /videos/:slug (SI-NN.X)

Owner-only status/metadata read (per `phase-03-videos/TD-11`, revision AMB-9). No listing in this phase.

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:** `VideoResponse`.

**Error responses:**
- 401: access token missing or invalid
- 404 VIDEO_NOT_FOUND: video missing or owned by another channel

---

#### GET /videos/:slug/playback (SI-NN.X)

Returns a short-lived presigned GET URL for the object at the row's `playback_key` (per `phase-03-videos/TD-09`; `phase-03-videos/TD-10`, revisions AMB-2 and iteration 9; `phase-03-videos/TD-03`, revision). The URL answers `Range` requests with `206 Partial Content`; on a 403 (expired URL, including a later seek) the client requests a new URL.

**Request headers:**
- Authorization: Bearer <access_token>

**Processing order:** load video (404 if not owner) → not `ready` → 409 `VIDEO_NOT_READY` → presign `GetObjectCommand` (`Key: playback_key`) with the public presigner, `expiresIn` = delivery TTL. `playback_key` is guaranteed non-null when `ready` (written by transition 3).

**Response 200:** `DeliveryUrlResponse` (`ResponseContentType` not overridden — the object is stored as `video/mp4`).

**Error responses:**
- 401: access token missing or invalid
- 404 VIDEO_NOT_FOUND: video missing or owned by another channel
- 409 VIDEO_NOT_READY: owner's video is not `ready`

---

#### GET /videos/:slug/download (SI-NN.X)

Same as playback — presigned `GetObjectCommand` on the row's `playback_key` — but carrying `ResponseContentDisposition: attachment; filename="{slug}.mp4"`. The original upload (`original_key`) is not served in this phase (per `phase-03-videos/TD-10`).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:** `DeliveryUrlResponse`.

**Error responses:**
- 401: access token missing or invalid
- 404 VIDEO_NOT_FOUND: video missing or owned by another channel
- 409 VIDEO_NOT_READY: owner's video is not `ready`

---

#### POST /videos/:slug/reprocess (SI-NN.X)

Re-enqueues a video that failed transiently (per `phase-03-videos/TD-12`, revisions AMB-12, AMB-13, AMB-14). No request body. The original stays at `original_key` (it is only deleted on permanent content rejections, which are not reprocessable).

**Request headers:**
- Authorization: Bearer <access_token>

**Processing order:** load video (404 if not owner) → conditional update transition 5 (`WHERE processing_status = 'failed' AND processing_error_code = 'PROCESSING_ERROR'`, clears the code, `processing_attempt = processing_attempt + 1` returning `n`); 0 rows → 409 `VIDEO_NOT_REPROCESSABLE` → `queue.add` with `jobId` `{videoId}-{n}`; on failure, compensating conditional update `processing → failed` restoring `PROCESSING_ERROR` (guard `processing_status = 'processing' AND processing_attempt = n`; counter **not** reverted) → 503 `QUEUE_UNAVAILABLE`.

**Response 202:** `VideoResponse` with `processingStatus: 'processing'`.

**Error responses:**
- 401: access token missing or invalid
- 404 VIDEO_NOT_FOUND: video missing or owned by another channel
- 409 VIDEO_NOT_REPROCESSABLE: video is `draft`, `processing`, `ready`, or `failed` with `INVALID_CONTENT` / `INVALID_SIZE` / `UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM` — or a concurrent reprocess won the conditional update
- 503 QUEUE_UNAVAILABLE: job enqueue failed; video back to `failed` + `PROCESSING_ERROR`

#### Validation Rules — Upload session

| Field | Rule | Source |
|-------|------|--------|
| title | string, 1–100 characters | `phase-03-videos/TD-02` (AMB-3) |
| fileName | string, non-empty, max 255, extension ∈ `.mp4 .m4v .mov .webm .mkv` (case-insensitive) | `phase-03-videos/TD-13` |
| contentType | ∈ `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` | `phase-03-videos/TD-13` |
| sizeBytes | integer, `1 ≤ sizeBytes ≤ 10737418240` | `phase-03-videos/TD-02` (AMB-5), `phase-03-videos/TD-13` |
| partNumbers | non-empty integer array, unique, each in `1..partCount` | `phase-03-videos/TD-02` |
| parts | non-empty array of `{ partNumber: 1–10000, etag: non-empty string }` | `phase-03-videos/TD-02` (AMB-10) |

### Authorization Matrix

Ownership = the video's `channel_id` equals the channel of the authenticated user (`JwtPayload.sub` → `channels.user_id`). Anonymous/public access depends on publication and visibility (phases 04/05) and is out of scope (per `phase-03-videos/TD-10`, revision AMB-2).

| Endpoint | Anonymous | Authenticated (other channel) | Owner | Notes |
|----------|-----------|-------------------------------|-------|-------|
| POST /videos | ✗ 401 | ✓ | ✓ | Creates a video owned by the caller's channel |
| POST /videos/:slug/upload/part-urls | ✗ 401 | ✗ 404 | ✓ | Only while `draft` |
| GET /videos/:slug/upload/parts | ✗ 401 | ✗ 404 | ✓ | Only while `draft` |
| POST /videos/:slug/upload/complete | ✗ 401 | ✗ 404 | ✓ | Only while `draft` |
| GET /videos/:slug | ✗ 401 | ✗ 404 | ✓ | Any status |
| GET /videos/:slug/playback | ✗ 401 | ✗ 404 | ✓ | Only when `ready` (else 409 `VIDEO_NOT_READY`) |
| GET /videos/:slug/download | ✗ 401 | ✗ 404 | ✓ | Only when `ready` (else 409 `VIDEO_NOT_READY`) |
| POST /videos/:slug/reprocess | ✗ 401 | ✗ 404 | ✓ | Only `failed` + `PROCESSING_ERROR` (else 409 `VIDEO_NOT_REPROCESSABLE`) |

### Error Catalog

**Error response format:** inherited from phase-02-auth (`phase-02-auth/TD-07`) — `{ statusCode: number, error: string, message: string }`, with `error` carrying the domain code below. New codes are `DomainException` subclasses in `src/common/exceptions/`, handled by the existing `DomainExceptionFilter`.

#### HTTP error codes

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| VIDEO_NOT_FOUND | 404 | Video not found | Any `/videos/:slug*` endpoint when the slug does not exist **or** belongs to another channel (same response for both). TDs fix only the 404 status; the code name is set here |
| VIDEO_NOT_IN_UPLOAD | 409 | Video is not accepting upload operations | part-urls / list-parts / complete when the video is not `draft`; complete losing a conditional update race (transition 1 or 2); `NoSuchUpload` resolved as "consumed" (per `phase-03-videos/TD-02`, revisions AMB-11, IC-5, IC-6) |
| UPLOAD_EXPIRED | 410 | Upload session has expired | part-urls / list-parts / complete: `NoSuchUpload`, video still `draft` and no object at `original_key`; video stays `draft` (per `phase-03-videos/TD-02`, revisions AMB-11, IC-6) |
| INVALID_UPLOAD_PARTS | 400 | Upload parts are invalid | complete: S3 `InvalidPart` / `InvalidPartOrder`; video stays `draft` (per `phase-03-videos/TD-02`, revision AMB-11) |
| INVALID_SIZE | 422 | Uploaded file size is invalid | complete: real size > 10 GiB or ≠ declared `sizeBytes`; conditional `draft → failed`, then object at `original_key` deleted, then 422 (per `phase-03-videos/TD-02`, revision IC-3) |
| INVALID_CONTENT | 422 | Uploaded file is not a supported video container | complete: first 4 KB match no allowed signature; conditional `draft → failed`, then object at `original_key` deleted, then 422 (per `phase-03-videos/TD-13`) |
| QUEUE_UNAVAILABLE | 503 | Processing queue is unavailable, try again | complete / reprocess: BullMQ `add` failed; compensation to `failed` + `PROCESSING_ERROR` (per `phase-03-videos/TD-01`, revisions AMB-13, IC-4; `phase-03-videos/TD-12`, revision AMB-13) |
| VIDEO_NOT_READY | 409 | Video is not ready | playback / download when the owner's video is not `ready` (per `phase-03-videos/TD-10`, revision AMB-2) |
| VIDEO_NOT_REPROCESSABLE | 409 | Video cannot be reprocessed | reprocess when the video is not `failed` + `PROCESSING_ERROR`, or a concurrent reprocess won (per `phase-03-videos/TD-11`, revision IC-2; `phase-03-videos/TD-12`, revision AMB-12) |
| VALIDATION_ERROR | 400 | _(array of field errors)_ | DTO validation failure — inherited from phase-02-auth |

#### Persisted `processing_error_code` values

Stored on the video and exposed as `processingErrorCode` in `VideoResponse` (per `phase-03-videos/TD-11`, revisions AMB-7, IC-3). Technical details go only to the worker log, never to the API.

| Code | Set by | Trigger | Reprocessable |
|------|--------|---------|---------------|
| INVALID_CONTENT | API (complete) | Container signature not in the allowlist (per `phase-03-videos/TD-13`) | No |
| INVALID_SIZE | API (complete) | `HeadObject` size > 10 GiB or ≠ declared (per `phase-03-videos/TD-02`) | No |
| UNSUPPORTED_FORMAT | Worker | ffprobe `format_name` ∉ {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`}, or ffprobe cannot parse the input at all (corrupt/truncated file — TD-13 assigns corrupt input to ffprobe without naming a code; mapped here) (per `phase-03-videos/TD-13`) | No |
| NO_VIDEO_STREAM | Worker | ffprobe finds no video stream, or `duration ≤ 0` (per `phase-03-videos/TD-13`) | No |
| PROCESSING_ERROR | Worker / API | Transient failure with the 3 attempts exhausted (worker), or enqueue compensation on complete/reprocess (API) (per `phase-03-videos/TD-12`; `phase-03-videos/TD-01`, revision IC-4) | **Yes** — the only one |

### Events/Messages

#### Queue `video-processing` — job `process`

BullMQ over Redis via `@nestjs/bullmq` (per `phase-03-videos/TD-01`). The Compose `redis` service runs with AOF persistence (`appendonly yes`) and a volume (per `phase-03-videos/TD-01`, revision AMB-13).

**Payload:**

```json
{ "videoId": "uuid", "attempt": 1 }
```

`attempt` is the `processing_attempt` value `n` written by the conditional update that moved the video to `processing` (per `phase-03-videos/TD-12`, revision AMB-14). The payload carries **no storage keys** — the worker reads them from the row (per `phase-03-videos/TD-03`, revision).

**Job options:** `jobId: '{videoId}-{n}'` (separator `-`; BullMQ forbids `:` in custom ids), `attempts: 3`, `backoff: { type: 'exponential', delay: 30000 }` (30 s, 60 s). Failed jobs are retained (`removeOnFail` keeps them); a new attempt never collides because `n` changes (per `phase-03-videos/TD-12`, revisions AMB-12, AMB-14).

**Producer:** `VideosService` in the API — on complete (`n = 1`) and on reprocess (`n + 1`), always **after** the conditional update to `processing`; enqueue failure triggers the compensation described in `### API Contracts` (per `phase-03-videos/TD-01`, revisions AMB-13, IC-4).

**Consumer:** `VideoProcessor` (`@Processor('video-processing')`) in the worker entrypoint — same codebase, separate bootstrap and container with distro `ffmpeg` (per `phase-03-videos/TD-06`). Worker options: default `lockDuration` (30 s, lock auto-renewed while async `execFile` runs) and `maxStalledCount: 1` set explicitly; the `stalled` event is logged. On boot the worker wipes the whole `WORKER_SCRATCH_DIR` volume (per `phase-03-videos/TD-15`, revision AMB-15).

**Trigger:** a video entered `processing` via complete or reprocess.

**Consumer pipeline (per job `{videoId, attempt: n}`):**
1. **Start guard** — re-read the video row; if `processing_status ≠ 'processing'` or `processing_attempt ≠ n` → log and finish the job **successfully** without writing anything (no scratch dir, no storage, no transition, no retry) (per `phase-03-videos/TD-15`, revision AMB-14). The row read here supplies `original_key` for the rest of the job.
2. Create scratch dir `{WORKER_SCRATCH_DIR}/{videoId}-{n}/`; removed in `finally` (per `phase-03-videos/TD-15`, revision AMB-15).
3. `HeadObject` on the row's `original_key` (S3 client, internal `S3_ENDPOINT`) — failure is transient (retry).
4. Presign a GET for `original_key` with the **internal** presigner (`S3_ENDPOINT`) and run `ffprobe` via async `execFile` on that URL (HTTP input with `Range`, no `pipe:0`) (per `phase-03-videos/TD-07`; `phase-03-videos/TD-04`, revision AMB-8; `phase-03-videos/TD-03`, revision).
5. Acceptance (per `phase-03-videos/TD-13`): ffprobe exits non-zero on a readable object → `UNSUPPORTED_FORMAT`; `format_name` ∉ {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`} → `UNSUPPORTED_FORMAT`; no video stream or `duration ≤ 0` → `NO_VIDEO_STREAM`. These are permanent: throw `UnrecoverableError` after the permanent-failure write (step 9).
6. Thumbnail (per `phase-03-videos/TD-07`, revision): `ffmpeg -ss {0.1 × duration} -i <internal url of original_key>` (seek before `-i`; first frame when `duration < 1 s`), one frame, JPEG, max width 1280 px keeping aspect, no upscale → `thumbnail.jpg` in the scratch dir.
7. Playback (per `phase-03-videos/TD-09` + revision): video codec `h264` **and** audio `aac` or absent → remux `-c copy -movflags +faststart`; otherwise transcode `-c:v libx264 -preset veryfast -crf 23 -c:a aac -b:a 128k -movflags +faststart`; no audio stream stays without audio → `playback.mp4` in the scratch dir.
8. Upload both files with `@aws-sdk/lib-storage` `Upload` (`partSize` 64 MiB, `queueSize` 4) to the deterministic keys `videos/{videoId}/thumbnail.jpg` (`ContentType: image/jpeg`) and `videos/{videoId}/playback.mp4` (`ContentType: video/mp4`), overwritten on retry (per `phase-03-videos/TD-15`; layout per `phase-03-videos/TD-03`).
9. Final conditional transition (`WHERE processing_status = 'processing' AND processing_attempt = n`):
   - success → transition 3 `ready` + metadata columns from the ffprobe of the **original** (`duration_seconds`, `width`, `height`, `video_codec`, `audio_codec`, `container_format`, `bit_rate`) **+ `playback_key` and `thumbnail_key`** set to the exact keys uploaded in step 8, all in one `UPDATE` (per `phase-03-videos/TD-03`, revision);
   - permanent rejection → transition 4 `failed` + code (keys stay `NULL`), **then** `DeleteObject` on `original_key` (per `phase-03-videos/TD-13`);
   - 0 rows affected → discard the result (keys are **not** written), log, finish without error and without retry (per `phase-03-videos/TD-15`, revision AMB-14).
10. Transient failure (any other thrown error) → BullMQ retries; on the last attempt (`job.attemptsMade + 1 === job.opts.attempts`) the processor first applies the conditional `processing → failed` with `PROCESSING_ERROR` (same `processing_attempt = n` guard), then rethrows (per `phase-03-videos/TD-12`).

**Delivery semantics:** at-least-once (BullMQ; stalled jobs are re-delivered). Idempotent by construction: deterministic output keys overwritten on retry, start guard + attempt-scoped conditional transitions (which also gate the key columns), per-job scratch dir (per `phase-03-videos/TD-12`, `phase-03-videos/TD-15`).

---

## Dependency Map

```
SI-03.1 (root — infra: libs, redis, minio, ffmpeg)
├── SI-03.2 — depends on SI-03.1 (o .env aponta para os serviços Compose)
│   ├── SI-03.5 — depends on SI-03.1, SI-03.2 (AWS SDK + storageConfig)
│   │   └── SI-03.6 — depends on SI-03.5 (estende StorageService)
│   │       ├── SI-03.11 — depends on SI-03.6, SI-03.10 (headObject para a regra NoSuchUpload)
│   │       ├── SI-03.15 — depends on SI-03.6, SI-03.10 (presignDeliveryGet)
│   │       └── SI-03.17 — depends on SI-03.1, SI-03.6 (ffmpeg + URL interna das fixtures)
│   └── SI-03.7 — depends on SI-03.1, SI-03.2 (BullMQ + queueConfig)
SI-03.3 (root — entidade Video + migration)
└── SI-03.8 — depends on SI-03.3 (transições sobre a entidade)
SI-03.4 (root — exceções de domínio)

SI-03.9 — depends on SI-03.4, SI-03.5, SI-03.8 (initiate: exceções, multipart, VideosModule)
└── SI-03.10 — depends on SI-03.9 (findOwnedBySlug + VideoResponse)
    ├── SI-03.11 — depends on SI-03.10, SI-03.6 (part-urls + resolveNoSuchUpload)
    │   └── SI-03.12 — depends on SI-03.11 (list-parts reutiliza resolveNoSuchUpload)
    │       └── SI-03.13 — depends on SI-03.12, SI-03.7, SI-03.8 (complete: partes, fila, transições 1/2/4)
    │           └── SI-03.14 — depends on SI-03.13 (reprocess reutiliza produtor e compensação)
    └── SI-03.15 — depends on SI-03.10, SI-03.6 (playback)
        └── SI-03.16 — depends on SI-03.15 (download + openapi.json; export final após SI-03.9..SI-03.14)

SI-03.17 — depends on SI-03.1, SI-03.6 (FfmpegService + fixtures)
└── SI-03.18 — depends on SI-03.17, SI-03.7, SI-03.8 (VideoProcessor: ffmpeg, contrato do job, transições 3/4)
    └── SI-03.19 — depends on SI-03.18, SI-03.13, SI-03.15 (worker entrypoint + container + E2E do pipeline completo)
```

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências, Redis, MinIO e ffmpeg no ambiente de desenvolvimento
- [ ] SI-03.2 — Configurar namespaces de storage, fila e worker
- [ ] SI-03.3 — Criar entidade Video e migration da tabela videos
- [ ] SI-03.4 — Declarar exceções de domínio do catálogo de vídeo
- [ ] SI-03.5 — Criar StorageModule com clientes interno/público e operações multipart
- [ ] SI-03.6 — Estender StorageService com operações de objeto, URLs de entrega e upload de saídas
- [ ] SI-03.7 — Criar QueueModule com a fila video-processing e o contrato do job
- [ ] SI-03.8 — Implementar as transições condicionais de processing_status
- [ ] SI-03.9 — Endpoint POST /videos (initiate)
- [ ] SI-03.10 — Endpoint GET /videos/:slug (status do dono)
- [ ] SI-03.11 — Endpoint POST /videos/:slug/upload/part-urls
- [ ] SI-03.12 — Endpoint GET /videos/:slug/upload/parts
- [ ] SI-03.13 — Endpoint POST /videos/:slug/upload/complete
- [ ] SI-03.14 — Endpoint POST /videos/:slug/reprocess
- [ ] SI-03.15 — Endpoint GET /videos/:slug/playback
- [ ] SI-03.16 — Endpoint GET /videos/:slug/download
- [ ] SI-03.17 — Implementar FfmpegService (probe, thumbnail, playback) com fixtures de vídeo
- [ ] SI-03.18 — Implementar VideoProcessor (pipeline do job process)
- [ ] SI-03.19 — Criar entrypoint e container do worker e provar o pipeline completo

**Full test suites:**

- [ ] Backend unit tests pass (`cd nestjs-project && npm test`)
- [ ] Backend integration tests pass (`cd nestjs-project && npm run test:integration`)
- [ ] E2E tests pass (`cd nestjs-project && npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && npm run lint`)
- [ ] Project builds successfully (`cd nestjs-project && npm run build`)
