---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-01T17:52:57-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-01T17:48:36-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T17:48:11-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-01T15:52:26-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no `nestjs-project` o serviço de armazenamento de arquivos (vídeos e thumbnails) e o serviço de processamento em segundo plano (filas), com upload de vídeos de até 10GB direto ao storage sem impacto na performance, pré-cadastro automático do vídeo como rascunho ao iniciar o upload, processamento automático após o upload (extração de duração e metadados e geração de thumbnail a partir de um frame do vídeo), URL única por vídeo, reprodução via streaming e download pelo usuário — com upload de até 10GB funcional, processamento automático, streaming funcionando e URLs únicas geradas.

---

## Step Implementations

### SI-03.1 — Infra: dependências, Redis e ffmpeg no ambiente local

**Description:** Prepara o ambiente para fila e processamento: instala as bibliotecas decididas, sobe o Redis com persistência e coloca o ffmpeg na imagem de dev/test.

**Technical actions:**

1. Instalar, dentro do container `nestjs-api`, `@nestjs/bullmq`, `bullmq`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` e `@aws-sdk/lib-storage` — os três `@aws-sdk/*` fixados na **mesma versão** (per `phase-03-videos/TD-01`, `phase-03-videos/TD-02`, `phase-03-videos/TD-04`, `phase-03-videos/TD-15`; library-refs `@nestjs/bullmq`, `bullmq`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/lib-storage`).
2. Adicionar o pacote `ffmpeg` da distro ao `apt install` do `Dockerfile.dev` (imagem de dev/test; um único `npm test` / `npm run test:e2e` roda a suíte inteira num container) (per `phase-03-videos/TD-14`, item 1; `phase-03-videos/TD-07`). Imagens de produção: pendência PB-11.
3. Adicionar ao `compose.yaml` o serviço `redis` com `appendonly yes`, `maxmemory-policy noeviction`, volume nomeado para os dados e healthcheck `redis-cli ping` (per `phase-03-videos/TD-01`, revisão AMB-13; library-refs `bullmq`).
4. Fazer `nestjs-api` depender de `redis` com `condition: service_healthy` no `compose.yaml` (regra de rede Docker do `CLAUDE.md`: o host é o nome do serviço).

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` sobe o serviço `redis` com status `healthy` antes de `nestjs-api` iniciar.
- `docker compose exec redis redis-cli CONFIG GET appendonly` retorna `yes` e `CONFIG GET maxmemory-policy` retorna `noeviction`.
- Uma chave gravada no Redis continua presente após `docker compose restart redis`.
- `docker compose exec nestjs-api ffmpeg -version` e `docker compose exec nestjs-api ffprobe -version` terminam com código 0.
- `package.json` declara os cinco pacotes, com `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` e `@aws-sdk/lib-storage` na mesma versão.

---

### SI-03.2 — Configurar namespaces de storage, fila e worker

**Description:** Cria as configs namespaced e as chaves validadas por Joi que storage, fila, entrega e worker consomem.

**Technical actions:**

1. Criar `src/config/storage.config.ts` — `registerAs('storage', ...)` com `endpoint` (`S3_ENDPOINT`), `publicEndpoint` (`S3_PUBLIC_ENDPOINT`), `region` (`S3_REGION`), `accessKeyId` (`S3_ACCESS_KEY_ID`), `secretAccessKey` (`S3_SECRET_ACCESS_KEY`), `bucket` (`S3_BUCKET`), `forcePathStyle` (`S3_FORCE_PATH_STYLE`) e `deliveryUrlTtlSeconds` (`DELIVERY_URL_TTL_SECONDS`) (per `phase-03-videos/TD-04`; `phase-03-videos/TD-10`, revisão do TTL; `phase-01-configuracao-base/TD-01`, `phase-01-configuracao-base/TD-03`).
2. Criar `src/config/queue.config.ts` — `registerAs('queue', ...)` com `redisUrl` (`REDIS_URL`, host = serviço `redis`) — e `src/config/worker.config.ts` — `registerAs('worker', ...)` com `scratchDir` (`WORKER_SCRATCH_DIR`) (per `phase-03-videos/TD-01`; library-refs `@nestjs/bullmq`; `phase-03-videos/TD-15`).
3. Estender `src/config/env.validation.ts`: `S3_ENDPOINT` e `S3_PUBLIC_ENDPOINT` URI obrigatórias; `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` obrigatórias; `S3_FORCE_PATH_STYLE` ∈ `'true' | 'false'`; `REDIS_URL` URI obrigatória; `WORKER_SCRATCH_DIR` string obrigatória; `DELIVERY_URL_TTL_SECONDS` inteiro positivo, `default(3600)`, `max(604800)` — limite de 7 dias do SigV4, que o `getSignedUrl` rejeita acima disso (per `phase-03-videos/TD-10`, revisão; `phase-01-configuracao-base/TD-02`; nota não bloqueante da validação, iteração 16).
4. Documentar as novas chaves em `.env.example` e `.env`: `S3_ENDPOINT=http://minio:9000` e `REDIS_URL=redis://redis:6379` (nomes de serviço do Compose), `S3_PUBLIC_ENDPOINT` = endpoint alcançável pelo cliente fora do Compose (em dev, `http://localhost:9000`), `S3_FORCE_PATH_STYLE=true`, `DELIVERY_URL_TTL_SECONDS=3600` (per `phase-03-videos/TD-04`; regra de rede Docker do `CLAUDE.md`). Valores de `S3_BUCKET` e `WORKER_SCRATCH_DIR`: pendência PB-8.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: default de `DELIVERY_URL_TTL_SECONDS`, limites 1 e 604800, chaves S3/Redis obrigatórias | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Com `DELIVERY_URL_TTL_SECONDS` ausente, a config `storage` expõe `deliveryUrlTtlSeconds = 3600`.
- `DELIVERY_URL_TTL_SECONDS=604801` ou `DELIVERY_URL_TTL_SECONDS=0` faz o boot falhar com erro de validação do Joi; `604800` é aceito.
- Ausência de `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET` ou `REDIS_URL` faz o boot falhar com erro de validação do Joi.
- `.env.example` lista todas as chaves novas, com hosts internos iguais aos nomes de serviço do Compose.

---

### SI-03.3 — Infra: MinIO e storage-init no Compose

**Description:** Sobe o MinIO como stand-in local de S3 e o serviço one-shot que cria o bucket, sem dar à aplicação nenhuma responsabilidade de administração do bucket.

**Technical actions:**

1. Adicionar ao `compose.yaml` o serviço `minio` com a última imagem oficial **fixada por tag** e um comentário explicando o pin (stand-in de S3 só para dev, nunca exposto à internet), volume nomeado, `MINIO_API_STALE_UPLOADS_EXPIRY=48h` (intervalo de cleanup no padrão) e healthcheck `mc ready local` — imagens oficiais recentes não trazem `curl` (per `phase-03-videos/TD-05`; `phase-03-videos/TD-12`, revisão MinIO; nota não bloqueante da validação, iteração 16). Tag exata: pendência PB-8.
2. Adicionar o serviço one-shot `storage-init` com a imagem oficial `amazon/aws-cli`, rodando `aws s3api create-bucket --bucket "$S3_BUCKET" --endpoint-url http://minio:9000` com as credenciais de `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, tratando `BucketAlreadyOwnedByYou` como sucesso, e dependendo de `minio` com `condition: service_healthy` (per `phase-03-videos/TD-05`, revisão). Tag da imagem: pendência PB-8.
3. Fazer `nestjs-api` depender de `storage-init` com `condition: service_completed_successfully` (o worker recebe a mesma dependência em SI-03.21) (per `phase-03-videos/TD-05`, revisão).
4. Atualizar `nestjs-project/CLAUDE.md` (seções de ambiente e verificação de readiness) com os serviços `redis`, `minio` e `storage-init`, as verificações `docker compose exec redis redis-cli ping` e `docker compose exec minio mc ready local`, e o registro de que em produção o bucket e a regra `AbortIncompleteMultipartUpload` de 2 dias são provisionados pela infraestrutura — a aplicação não chama `CreateBucket` nem `PutBucketLifecycleConfiguration` (per `phase-03-videos/TD-12`, revisões; `phase-03-videos/TD-05`, revisão).

**Tests:** _(empty — Infra)_

**Dependencies:** SI-03.1 (mesmo `compose.yaml` e serviço `redis`), SI-03.2 (chaves `S3_*` no `.env`)

**Acceptance criteria:**

- `docker compose up -d` deixa `minio` `healthy` pelo healthcheck `mc ready local`, `storage-init` encerrado com código 0, e só então inicia `nestjs-api`.
- Um segundo `docker compose up -d` com o bucket já existente encerra `storage-init` com código 0 de novo.
- `aws s3api head-bucket --bucket "$S3_BUCKET"` contra o MinIO responde sucesso após o `up`.
- `aws s3api get-bucket-cors` contra o bucket responde `NoSuchCORSConfiguration` (bucket sem CORS nesta fase).
- O smoke do Compose confirma que a imagem MinIO fixada aceita `MINIO_API_STALE_UPLOADS_EXPIRY=48h` (servidor sobe sem erro de configuração e `mc admin config get local api` mostra `stale_uploads_expiry=48h`).

---

### SI-03.4 — Suporte de teste: fixtures de vídeo e helpers de storage e fila

**Description:** Entrega os fixtures reproduzíveis e os helpers de isolamento que todos os testes de integração/e2e de storage, fila e worker usam.

**Technical actions:**

1. Criar `test/fixtures/video/generate-fixtures.sh` — gera com as fontes sintéticas do ffmpeg (`testsrc2` + `sine`, 2 s, 320×180) os fixtures `h264-aac.mp4` (sem faststart, caminho de remux), `vp9-opus.webm` (caminho de transcode), `audio-only.m4a`, `image.jpg`, `not-video.pdf` e `truncated.mp4`; commitar os arquivos gerados (total < 1 MB) (per `phase-03-videos/TD-14`, item 2).
2. Criar `src/test/s3.ts` — cria o bucket de teste (`S3_BUCKET` do ambiente de teste, ex.: `streamtube-media-test`) no setup e remove as chaves por suíte. Criar bucket é permitido no código de teste, nunca no da aplicação (per `phase-03-videos/TD-14`, item 3; `phase-03-videos/TD-05`, revisão).
3. Criar `src/test/presigned-request.ts` — envia a requisição de uma URL pré-assinada (assinada para `S3_PUBLIC_ENDPOINT`) ao endpoint interno `S3_ENDPOINT`, **preservando o header `Host` original** da URL assinada (per `phase-03-videos/TD-14`, revisão IC-1).
4. Criar `src/test/queue.ts` — `prefix` BullMQ único por execução de teste e helper `queue.obliterate({ force: true })` para o `beforeEach` (per `phase-03-videos/TD-14`, item 3; library-refs `bullmq`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `presigned-request` helper | Integration: URL assinada para o endpoint público aceita pelo MinIO via endpoint interno com `Host` preservado; sem preservar o `Host` → 403 | `src/test/presigned-request.integration-spec.ts` |

**Dependencies:** SI-03.1 (ffmpeg e libs), SI-03.2 (config de storage/fila), SI-03.3 (MinIO)

**Acceptance criteria:**

- `test/fixtures/video/` contém os seis fixtures, com tamanho total abaixo de 1 MB.
- `ffprobe` de `h264-aac.mp4` mostra vídeo `h264` 320×180, áudio `aac` e duração de 2 s ± 0,1 s; `vp9-opus.webm` mostra `vp9` + `opus`.
- Um `PUT` numa URL pré-assinada para `S3_PUBLIC_ENDPOINT`, enviado pelo helper ao `S3_ENDPOINT`, é aceito pelo MinIO (200) e o objeto passa a existir.
- A mesma URL enviada ao `S3_ENDPOINT` sem preservar o `Host` é recusada pelo MinIO com 403 `SignatureDoesNotMatch`.
- Depois de `obliterate`, a fila do prefixo de teste não tem jobs.

---

### SI-03.5 — Criar entidade Video e migration da tabela videos

**Description:** Persiste o vídeo, seus estados de processamento e as chaves de storage num único lugar compartilhado por API e worker.

**Technical actions:**

1. Criar `src/videos/video.types.ts` com os enums `ProcessingStatus` (`draft`, `processing`, `ready`, `failed`) e `ProcessingErrorCode` (`INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`, `PROCESSING_ERROR`) (per `phase-03-videos/TD-11` + revisões; `phase-03-videos/TD-06`).
2. Criar `src/videos/entities/video.entity.ts` — entidade `Video` com os campos, tipos e constraints de `### Data Model → Video`: PK `uuid` **sem** geração no banco (`@PrimaryColumn`, atribuída pela aplicação), `slug` `varchar(11)` unique, `channel_id` com `@ManyToOne(() => Channel)`, `processing_status` default `draft`, `processing_attempt` default `0`, `original_key` not null, `playback_key` / `thumbnail_key` e metadados nullable (per `phase-03-videos/TD-11`, `phase-03-videos/TD-03` revisão, `phase-03-videos/TD-08`; nota não bloqueante da validação, iteração 15). Nulabilidade de `size_bytes`: pendência PB-4; nome de `upload_id`: pendência PB-5.
3. Criar a migration `src/database/migrations/{timestamp}-CreateVideos.ts` — tipo enum de `processing_status`, tabela `videos`, FK `channel_id → channels.id`, unique em `slug`, índice em `channel_id`, `down` revertendo tudo (padrão das migrations de phase-01/phase-02).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: constraints, defaults | `src/videos/entities/video.entity.integration-spec.ts` |
| migration `CreateVideos` | Integration: up/down | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Inserir um `Video` sem `processing_status` nem `processing_attempt` persiste `draft` e `0`.
- Inserir dois vídeos com o mesmo `slug` — o segundo falha por violação de unique.
- Inserir um vídeo com `channel_id` inexistente falha por violação de FK.
- Inserir um vídeo sem `original_key` falha por violação de not null.
- Gravar `processing_status = 'uploaded'` falha (valor fora do enum).
- `migration:revert` remove a tabela `videos` e o tipo enum.

---

### SI-03.6 — Declarar exceções de domínio do catálogo de vídeo

**Description:** Declara no módulo de vídeos as exceções que o `DomainExceptionFilter` herdado converte no envelope de erro, com os `errorCode`s exatos do Error Catalog.

**Technical actions:**

1. Criar `src/videos/exceptions/video.exceptions.ts` com subclasses de `DomainException`: `InvalidUploadPartsException` (`INVALID_UPLOAD_PARTS`, 400), `VideoNotInUploadException` (`VIDEO_NOT_IN_UPLOAD`, 409), `VideoNotReprocessableException` (`VIDEO_NOT_REPROCESSABLE`, 409), `VideoNotReadyException` (`VIDEO_NOT_READY`, 409), `UploadExpiredException` (`UPLOAD_EXPIRED`, 410), `InvalidSizeException` (`INVALID_SIZE`, 422), `InvalidContentException` (`INVALID_CONTENT`, 422) e `QueueUnavailableException` (`QUEUE_UNAVAILABLE`, 503) (per `### Error Catalog`; `phase-02-auth/TD-07`).
2. Criar `VideoNotFoundException` (404) no mesmo arquivo, usada para "vídeo inexistente ou de outro canal" com a mesma resposta nos dois casos. O `errorCode` não é fixado por nenhum TD: **pendência PB-3** — resolver antes de implementar.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| exceções de vídeo + `DomainExceptionFilter` | Unit: cada exceção produz o envelope `{ statusCode, error, message }` com o status e o `errorCode` do catálogo | `src/videos/exceptions/video.exceptions.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Cada exceção, ao passar pelo `DomainExceptionFilter`, produz uma resposta com o `statusCode` e o `error` listados no `### Error Catalog` (ex.: `UploadExpiredException` → 410 `UPLOAD_EXPIRED`; `QueueUnavailableException` → 503 `QUEUE_UNAVAILABLE`).
- `VideoNotFoundException` produz 404 com corpo idêntico para "vídeo inexistente" e "vídeo de outro canal".

---

### SI-03.7 — Criar StorageModule com clientes interno/público e operações multipart

**Description:** Isola o acesso ao S3/MinIO num módulo próprio, com o split de endpoints de TD-04 e as operações multipart da sessão de upload, traduzindo erros do S3 para erros de storage sem conhecer o domínio de vídeo.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` com dois `S3Client` — interno em `S3_ENDPOINT` (chamadas da própria API/worker e presign interno) e público em `S3_PUBLIC_ENDPOINT` (usado **só** para assinar URLs entregues a clientes) — ambos com `region`, credenciais e `forcePathStyle` da config `storage` (per `phase-03-videos/TD-04` + revisão AMB-8; library-refs `@aws-sdk/client-s3`).
2. Criar `src/storage/storage.service.ts` com `createMultipartUpload(key)` → `UploadId`, `listParts(key, uploadId)` → `{ partNumber, etag, size }[]` (paginando por `PartNumberMarker` até cobrir até 10.000 partes) e `completeMultipartUpload(key, uploadId, parts)` (per `phase-03-videos/TD-02` + revisão AMB-10; library-refs `@aws-sdk/client-s3`).
3. Adicionar `presignUploadParts(key, uploadId, partNumbers)` — `getSignedUrl` de `UploadPartCommand` com o cliente **público** (per `phase-03-videos/TD-02`; `phase-03-videos/TD-04`, revisão AMB-8; library-refs `@aws-sdk/s3-request-presigner`). Validade das URLs de parte: pendência PB-6.
4. Criar `src/storage/storage.errors.ts` e traduzir `NoSuchUpload` → `MultipartUploadNotFoundError` e `InvalidPart` / `InvalidPartOrder` → `InvalidMultipartPartsError` em `listParts` / `completeMultipartUpload` (per `phase-03-videos/TD-02`, revisões AMB-11/IC-5). O módulo não expõe `CreateBucket` nem `PutBucketLifecycleConfiguration` (per `phase-03-videos/TD-05` revisão; `phase-03-videos/TD-12` revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageModule` | Unit: compilation test | `src/storage/storage.module.spec.ts` |
| `StorageService` (multipart) | Integration: MinIO real, bucket de teste — create → parte via helper → `listParts` → complete; tradução de `NoSuchUpload` e `InvalidPart` | `src/storage/storage.service.integration-spec.ts` |

**Dependencies:** SI-03.2 (config `storage`), SI-03.3 (MinIO), SI-03.4 (bucket de teste e helper de URL pré-assinada)

**Acceptance criteria:**

- `createMultipartUpload` + `PUT` da parte 1 numa URL de `presignUploadParts` + `listParts` devolve a parte 1 com `etag` e `size` iguais aos do envio.
- `completeMultipartUpload` com a lista correta monta o objeto na chave pedida, com tamanho igual à soma das partes.
- `listParts` ou `completeMultipartUpload` sobre um `uploadId` abortado lança `MultipartUploadNotFoundError`.
- `completeMultipartUpload` com um `etag` errado lança `InvalidMultipartPartsError`.
- As URLs de `presignUploadParts` têm o host de `S3_PUBLIC_ENDPOINT`.

---

### SI-03.8 — Estender StorageService com operações de objeto, URLs de entrega e upload de saídas

**Description:** Completa o StorageService com o que o complete, a entrega e o worker precisam: `HeadObject`, leitura dos primeiros bytes, remoção, URLs de leitura pública/interna e upload multipart de arquivos locais.

**Technical actions:**

1. Adicionar `headObject(key)` → `{ contentLength }` ou `null` quando o objeto não existe, `readHead(key, 4096)` → `Buffer` via `GetObject` com `Range: bytes=0-4095`, e `deleteObject(key)` (per `phase-03-videos/TD-02`, revisões IC-3/IC-6; `phase-03-videos/TD-13`; library-refs `@aws-sdk/client-s3`).
2. Adicionar `presignDeliveryUrl(key, options?)` — `getSignedUrl` de `GetObjectCommand` com o cliente **público** e `expiresIn` = `deliveryUrlTtlSeconds`; com `options.downloadFileName`, inclui `ResponseContentDisposition: attachment; filename="{downloadFileName}"` (per `phase-03-videos/TD-10` + revisões; `phase-03-videos/TD-04`, revisão AMB-8; library-refs `@aws-sdk/s3-request-presigner`).
3. Adicionar `presignInternalReadUrl(key)` — `getSignedUrl` de `GetObjectCommand` com o cliente **interno** (`S3_ENDPOINT`), usado só pelo worker como entrada do ffprobe/ffmpeg (per `phase-03-videos/TD-04` e `phase-03-videos/TD-07`, revisões AMB-8). Validade: pendência PB-12.
4. Adicionar `uploadFile(key, filePath, contentType)` — `Upload` de `@aws-sdk/lib-storage` com o cliente interno, `Body` = `fs.createReadStream`, `ContentLength` do `stat`, `ContentType`, `partSize` 64 MiB, `queueSize` 4 e `leavePartsOnError: false` (per `phase-03-videos/TD-15`; library-refs `@aws-sdk/lib-storage`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` (objeto, entrega, upload) | Integration: MinIO real — `headObject` existente/ausente, `readHead`, `deleteObject`, `Range` → 206 na URL de entrega via helper, `Content-Disposition` no download, `uploadFile` preserva `ContentType` | `src/storage/storage.service.integration-spec.ts` |

**Dependencies:** SI-03.7

**Acceptance criteria:**

- `headObject` de uma chave existente devolve o tamanho real; de uma chave ausente devolve `null`.
- `readHead` de um objeto maior que 4 KB devolve exatamente os primeiros 4096 bytes.
- Um `GET` com `Range: bytes=0-1023` numa URL de `presignDeliveryUrl` (via helper com `Host` preservado) responde `206 Partial Content`; a URL carrega `X-Amz-Expires` igual a `DELIVERY_URL_TTL_SECONDS`.
- Um `GET` numa URL com `downloadFileName = "abc.mp4"` responde com `Content-Disposition: attachment; filename="abc.mp4"`.
- As URLs de `presignInternalReadUrl` têm o host de `S3_ENDPOINT`.
- `uploadFile` de um arquivo local grava o objeto com o `ContentType` pedido e o tamanho do arquivo.

---

### SI-03.9 — Criar QueueModule com a fila video-processing e o produtor do job

**Description:** Conecta a aplicação ao Redis via `@nestjs/bullmq` e expõe um produtor que enfileira o job `process` com o `jobId` por tentativa, retries e backoff decididos.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` — `BullModule.forRootAsync` com `connection: { url }` vindo da config `queue` e `BullModule.registerQueue({ name: 'video-processing' })`; constantes da fila e do job (`video-processing`, `process`) em `src/queue/queue.constants.ts` (per `phase-03-videos/TD-01`; library-refs `@nestjs/bullmq`).
2. Criar `src/queue/video-processing.producer.ts` — `enqueue(videoId, attempt)` faz `queue.add('process', { videoId, attempt }, { jobId, attempts: 3, backoff: { type: 'exponential', delay: 30000 } })` com `jobId` = `{videoId}-{attempt}` e propaga a falha do `add` para o chamador (per `phase-03-videos/TD-12`, revisões AMB-12/AMB-14; library-refs `bullmq`). Limite de tempo do `add`: pendência PB-13.
3. Garantir que o `QueueModule` só **produz**: nenhum `@Processor` é registrado nele nem no `AppModule` (o consumidor fica no worker, SI-03.23) (per `phase-03-videos/TD-06`; `phase-03-videos/TD-02`, revisão AMB-5 item 4).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `QueueModule` | Unit: compilation test | `src/queue/queue.module.spec.ts` |
| `VideoProcessingProducer` | Integration: Redis real com `prefix` de teste — `jobId`, payload e opções; dedup do mesmo `jobId`; novo `jobId` para nova tentativa | `src/queue/video-processing.producer.integration-spec.ts` |

**Dependencies:** SI-03.1 (Redis e libs), SI-03.2 (config `queue`), SI-03.4 (helper de fila)

**Acceptance criteria:**

- `enqueue(v, 1)` cria na fila `video-processing` o job `v-1`, nome `process`, payload `{ videoId: v, attempt: 1 }`, `attempts: 3` e backoff exponencial de 30000 ms.
- Chamar `enqueue(v, 1)` duas vezes com o job ainda na fila mantém um único job `v-1`.
- Com o job `v-1` retido como falho, `enqueue(v, 2)` cria o job `v-2`.
- Com o Redis inacessível, `enqueue` rejeita (não resolve como sucesso).

---

### SI-03.10 — Implementar base do VideosService: posse, guardas da sessão de upload e transições condicionais

**Description:** Cria o módulo de vídeos com o que todos os endpoints e o worker compartilham: resolução do canal do usuário, busca do vídeo do dono, guardas de `draft`, resolução de `NoSuchUpload` e os updates condicionais da máquina de estados.

**Technical actions:**

1. Adicionar `ChannelsService.findByUserId(userId)` em `src/channels/channels.service.ts` (a busca do canal pertence ao módulo de canais) e criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])`, importando `ChannelsModule`, `StorageModule` e `QueueModule`; registrar `VideosModule` no `AppModule` (per `phase-03-videos/TD-02`, revisão AMB-3; princípio de responsabilidade única do `CLAUDE.md`).
2. Criar `src/videos/video-state.repository.ts` com um método por transição de `### Data Model → Máquina de estados`, cada um como `UPDATE … WHERE <guarda> RETURNING processing_attempt` que informa se aplicou: `toProcessingFromDraft(id, sizeBytes)`, `toFailedFromDraft(id, code, sizeBytes)`, `toProcessingFromFailed(id)`, `compensateEnqueueFailure(id)` (só se `processing` → `failed` + `PROCESSING_ERROR`, sem mexer em `processing_attempt`), `toReady(id, attempt, metadata, keys)` e `toFailedFromProcessing(id, attempt, code)` — exportado para o worker (per `phase-03-videos/TD-11` revisões IC-2/IC-3; `phase-03-videos/TD-12` revisões AMB-12/AMB-13/AMB-14; `phase-03-videos/TD-15` revisão AMB-14; `phase-03-videos/TD-01` revisões AMB-13/IC-4; `phase-03-videos/TD-06`).
3. Criar em `src/videos/videos.service.ts` `findOwnedBySlug(userId, slug)` — busca pelo `slug` restrita ao `channel_id` do canal do usuário; ausente ou de outro canal → `VideoNotFoundException` (per `phase-03-videos/TD-10` revisão AMB-2; `phase-03-videos/TD-11` revisão AMB-9). `errorCode`: pendência PB-3.
4. Adicionar `assertInUpload(video)` (fora de `draft` → `VideoNotInUploadException`) e `resolveNoSuchUpload(video)` — relê o vídeo: fora de `draft` → `VideoNotInUploadException`; em `draft`, `headObject(original_key)`: existe → `VideoNotInUploadException`; não existe → `UploadExpiredException`, sem alterar o vídeo (per `phase-03-videos/TD-02`, revisões AMB-11/IC-5/IC-6).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `ChannelsService.findByUserId` | Integration: DB contract | `src/channels/channels.service.integration-spec.ts` |
| `VideoStateRepository` | Integration: cada guarda aplica/recusa; corrida entre dois `toProcessingFromDraft`; `processing_attempt` | `src/videos/video-state.repository.integration-spec.ts` |
| `VideosService` (posse e guardas) | Unit: `findOwnedBySlug` de outro canal; ramos de `resolveNoSuchUpload` (mock repo/storage) | `src/videos/videos.service.spec.ts` |

**Dependencies:** SI-03.5 (entidade), SI-03.6 (exceções), SI-03.8 (`headObject`), SI-03.9 (`QueueModule`)

**Acceptance criteria:**

- `toProcessingFromDraft` num vídeo `draft` deixa `processing`, `processing_attempt` 0 → 1 e grava `size_bytes`; num vídeo `processing` afeta 0 linhas e não muda nada.
- Duas chamadas concorrentes de `toProcessingFromDraft` para o mesmo vídeo: exatamente uma aplica.
- `toProcessingFromFailed` só aplica em `failed` + `PROCESSING_ERROR`; ao aplicar, `processing_error_code` fica `NULL` e `processing_attempt` é incrementado.
- `compensateEnqueueFailure` leva `processing` → `failed` + `PROCESSING_ERROR` sem alterar `processing_attempt`.
- `toReady` / `toFailedFromProcessing` com `attempt` diferente de `processing_attempt` afetam 0 linhas.
- `toFailedFromDraft` grava o `processing_error_code` e o `size_bytes` informados e só aplica em `draft`.

---

### SI-03.11 — Criar detector de assinatura de container

**Description:** Classifica os primeiros 4 KB do objeto montado como ISO-BMFF, Matroska/WebM ou desconhecido, sem relação com o MIME declarado.

**Technical actions:**

1. Criar `src/videos/container-signature.ts` — `detectContainer(head: Buffer)` → `'iso-bmff' | 'matroska' | null`: ISO-BMFF quando há a caixa `ftyp` no offset 4; Matroska/WebM quando o buffer começa com o magic EBML `1A 45 DF A3` (per `phase-03-videos/TD-13`).
2. A função não recebe o `contentType` declarado: a assinatura só precisa estar entre os formatos permitidos (per `phase-03-videos/TD-13`, revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `detectContainer` | Unit: fixtures `h264-aac.mp4`, `vp9-opus.webm`, `audio-only.m4a`, `not-video.pdf`, `image.jpg` | `src/videos/container-signature.spec.ts` |

**Dependencies:** SI-03.4 (fixtures)

**Acceptance criteria:**

- Os primeiros 4 KB de `h264-aac.mp4` são classificados como `iso-bmff` e os de `vp9-opus.webm` como `matroska`.
- Os primeiros 4 KB de `audio-only.m4a` são classificados como `iso-bmff` (passa a assinatura; a rejeição fica para o ffprobe).
- Os primeiros 4 KB de `not-video.pdf` e de `image.jpg` são classificados como `null`.
- Um buffer vazio é classificado como `null`.

---

### SI-03.12 — Endpoint POST /videos (initiate)

**Route:** POST /videos
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Authenticated (vídeo criado no próprio canal)

**Description:** Pré-cadastra o vídeo como `draft` com slug único e abre o multipart upload no storage, sem receber bytes do vídeo.

**Technical actions:**

1. Criar `src/videos/dto/create-video.dto.ts` — `title`, `fileName`, `contentType`, `sizeBytes` com as regras de `### API Contracts → Validation Rules — Upload session` (per `phase-03-videos/TD-02` revisões AMB-3/AMB-5; `phase-03-videos/TD-13`). Correspondência extensão × `contentType`: pendência PB-10.
2. Criar `src/videos/slug.util.ts` — slug de 11 caracteres base64url a partir de 8 bytes de `crypto.randomBytes` (per `phase-03-videos/TD-08`).
3. Criar `VideosService.initiate(userId, dto)`: resolve o canal (`findByUserId`), gera o `id` com `crypto.randomUUID()` **antes** do insert, monta `original_key = videos/{id}/original`, chama `createMultipartUpload(original_key)`, insere a linha `draft` com `upload_id` e `original_key`; em violação de unique de `slug`, gera novo slug e reinsere **reutilizando o mesmo `id`** (per `phase-03-videos/TD-08`; `phase-03-videos/TD-03` revisão; nota não bloqueante da validação, iteração 15). Persistência do `sizeBytes` declarado e dos demais campos: pendência PB-4.
4. Criar `src/videos/videos.controller.ts` (`@Controller('videos')`) com `POST /videos` → `@HttpCode(201)` e `@ApiOperation` / `@ApiResponse` (201, 400, 401, com `ApiErrorEnvelope`) (per `openapi-docs-nestjs/TD-01`, revisão). Corpo da resposta 201: pendência PB-2.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateSlug` | Unit: 11 caracteres do alfabeto base64url | `src/videos/slug.util.spec.ts` |
| `VideosService.initiate` | Unit: retry de colisão de slug reutiliza o mesmo `id` (mock repo) | `src/videos/videos.service.spec.ts` |
| `VideosService.initiate` | Integration: linha `draft` com `original_key` e `upload_id` válido no MinIO | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.10

**Acceptance criteria:**

- `POST /videos` com `{ title, fileName: "a.mp4", contentType: "video/mp4", sizeBytes: 1048576 }` e token válido retorna `201`; o banco passa a ter um vídeo `draft` no canal do usuário, com slug de 11 caracteres, `original_key = videos/{id}/original` e `processing_attempt = 0`.
- `POST /videos` com `sizeBytes: 10737418241` retorna `400` com `error: "VALIDATION_ERROR"`; com `sizeBytes: 10737418240` retorna `201`.
- `POST /videos` com `contentType: "application/pdf"`, `fileName: "a.avi"` ou `title` com 101 caracteres retorna `400` com `error: "VALIDATION_ERROR"`.
- `POST /videos` sem token retorna `401`.
- O `upload_id` gravado é aceito pelo MinIO (`ListParts` sobre ele responde sem erro e sem partes).
- Dois vídeos criados em sequência nunca compartilham `slug`.

---

### SI-03.13 — Endpoint GET /videos/:slug (status do dono)

**Route:** GET /videos/:slug
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner

**Description:** Dá ao dono a leitura do status e dos metadados do vídeo, para distinguir "processando" de "falhou" sem consultar o banco.

**Technical actions:**

1. Criar `src/videos/dto/video-response.dto.ts` e o mapper `src/videos/video-response.mapper.ts` com os campos de `### API Contracts → GET /videos/:slug`: `processingErrorCode` só quando `failed`; `durationSeconds`, `width`, `height`, `videoCodec`, `audioCodec`, `containerFormat`, `bitRate`, `sizeBytes` só quando `ready` (per `phase-03-videos/TD-11`, revisões AMB-4/AMB-9).
2. Criar `VideosService.getOwned(userId, slug)` — `findOwnedBySlug` + mapper (per `phase-03-videos/TD-11`, revisão AMB-9).
3. Adicionar `GET /videos/:slug` ao `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 401, 404) (per `openapi-docs-nestjs/TD-01`, revisão). `errorCode` do 404: pendência PB-3.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `toVideoResponse` | Unit: presença condicional de `processingErrorCode` e dos metadados por status | `src/videos/video-response.mapper.spec.ts` |

**Dependencies:** SI-03.10, SI-03.12 (`VideosController`)

**Acceptance criteria:**

- `GET /videos/{slug}` do dono com vídeo `draft` retorna `200` com `processingStatus: "draft"`, sem `processingErrorCode` e sem metadados.
- `GET /videos/{slug}` do dono com vídeo `failed` + `NO_VIDEO_STREAM` retorna `200` com `processingErrorCode: "NO_VIDEO_STREAM"`.
- `GET /videos/{slug}` do dono com vídeo `ready` retorna `200` com `durationSeconds`, `width`, `height`, `videoCodec`, `containerFormat` e `sizeBytes`.
- `GET /videos/{slug}` de um vídeo de outro canal retorna `404` com corpo idêntico ao de um slug inexistente.
- `GET /videos/{slug}` sem token retorna `401`.

---

### SI-03.14 — Endpoint GET /videos/:slug/upload/parts

**Route:** GET /videos/:slug/upload/parts _(path e método propostos — pendência PB-1)_
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (só `draft`)

**Description:** Devolve ao dono as partes que o storage já recebeu, para retomar o upload mesmo sem estado local no cliente.

**Technical actions:**

1. Criar `VideosService.listUploadedParts(userId, slug)` — `findOwnedBySlug` → `assertInUpload` → `listParts(original_key, upload_id)`; `MultipartUploadNotFoundError` → `resolveNoSuchUpload` (per `phase-03-videos/TD-02`, revisões AMB-10/AMB-11/IC-5/IC-6).
2. Criar o DTO de resposta (`partNumber`, `etag`, tamanho da parte) e a rota no `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409, 410) (per `openapi-docs-nestjs/TD-01`, revisão). Nome do campo de tamanho e envelope da lista: pendência PB-2.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.listUploadedParts` | Integration: MinIO real — parte enviada via helper aparece na lista; upload abortado + `draft` + original ausente → `UploadExpiredException` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.12 (vídeo `draft` com `upload_id`)

**Acceptance criteria:**

- Depois de enviar a parte 1 direto ao MinIO, `GET /videos/{slug}/upload/parts` retorna `200` com a parte 1, seu `etag` e seu tamanho.
- Com o vídeo em `processing`, retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.
- Com o multipart abortado, o vídeo em `draft` e o original ausente, retorna `410` com `error: "UPLOAD_EXPIRED"` e o vídeo continua `draft`.
- Com o multipart consumido (original já montado) e o vídeo ainda em `draft`, retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.
- Para vídeo de outro canal, retorna `404`.

---

### SI-03.15 — Endpoint POST /videos/:slug/upload/part-urls

**Route:** POST /videos/:slug/upload/part-urls _(path e método propostos — pendência PB-1)_
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (só `draft`)

**Description:** Emite URLs pré-assinadas públicas para o cliente enviar as partes direto ao storage, inclusive na retomada.

**Technical actions:**

1. Criar `VideosService.getPartUrls(userId, slug, partNumbers)` — `findOwnedBySlug` → `assertInUpload` → `presignUploadParts(original_key, upload_id, partNumbers)` com o presigner público (per `phase-03-videos/TD-02`; `phase-03-videos/TD-04`, revisão AMB-8). Se o endpoint consulta o S3 antes de assinar (e portanto aplica `resolveNoSuchUpload`): pendência PB-7.
2. Criar os DTOs de requisição/resposta (números de parte em 1–10000) e a rota no `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 400, 401, 404, 409) (per `openapi-docs-nestjs/TD-01`, revisão). Nomes de campo e tamanho máximo do lote: pendência PB-2; validade das URLs: pendência PB-6.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getPartUrls` | Integration: MinIO real — URL com host público aceita o `PUT` da parte via helper | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.12

**Acceptance criteria:**

- Pedir as partes 1 e 2 de um vídeo `draft` retorna `200` com uma URL por parte, todas com o host de `S3_PUBLIC_ENDPOINT`.
- Um `PUT` da parte 1 na URL devolvida (via helper com `Host` preservado) responde `200` com `ETag`.
- Pedir `partNumber` 0 ou 10001 retorna `400` com `error: "VALIDATION_ERROR"`.
- Com o vídeo fora de `draft`, retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.
- Para vídeo de outro canal, retorna `404`.

---

### SI-03.16 — Endpoint POST /videos/:slug/upload/complete

**Route:** POST /videos/:slug/upload/complete _(path e método propostos — pendência PB-1)_
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (só `draft`)

**Description:** Conclui o upload, valida tamanho e assinatura do objeto montado e, se válido, leva o vídeo a `processing` e enfileira o job — com rejeição, corrida e falha de fila tratadas sem deixar o vídeo sem saída.

**Technical actions:**

1. Criar `src/videos/dto/complete-upload.dto.ts` — `parts: [{ partNumber, etag }]` não vazio, `partNumber` 1–10000, `etag` não vazia (per `phase-03-videos/TD-02`, revisão AMB-10).
2. Criar `VideosService.complete(userId, slug, parts)` na ordem fixa: `findOwnedBySlug` → `assertInUpload` → `completeMultipartUpload` (`MultipartUploadNotFoundError` → `resolveNoSuchUpload`; `InvalidMultipartPartsError` → `InvalidUploadPartsException`, vídeo continua `draft`) → `headObject(original_key)`: tamanho real > 10737418240 ou ≠ `sizeBytes` declarado → `INVALID_SIZE` → `readHead(original_key)` + `detectContainer`: `null` → `INVALID_CONTENT` (per `phase-03-videos/TD-02`, revisões IC-3/AMB-11/IC-5/IC-6; `phase-03-videos/TD-13` + revisão). Fonte do `sizeBytes` declarado: pendência PB-4.
3. Rejeição (`INVALID_SIZE` / `INVALID_CONTENT`) na ordem **update → delete → 422**: `toFailedFromDraft(id, code, sizeReal)`; se afetar 0 linhas → `VideoNotInUploadException` sem apagar o objeto; senão `deleteObject(original_key)` e lança `InvalidSizeException` / `InvalidContentException`; nenhum job é enfileirado (per `phase-03-videos/TD-11`, revisão IC-3; nota não bloqueante da validação, iteração 14).
4. Sucesso: `toProcessingFromDraft(id, sizeReal)` (0 linhas → `VideoNotInUploadException`) → `enqueue(id, attempt)`; se o `add` falhar → `compensateEnqueueFailure(id)` (`processing → failed` + `PROCESSING_ERROR`, objeto preservado) e `QueueUnavailableException` (per `phase-03-videos/TD-01`, revisões AMB-13/IC-4; `phase-03-videos/TD-12`, revisão AMB-14).
5. Adicionar a rota ao `VideosController` com `@ApiOperation` / `@ApiResponse` (sucesso, 400, 401, 404, 409, 410, 422, 503) (per `openapi-docs-nestjs/TD-01`, revisão). Status de sucesso e corpo: pendência PB-2.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.complete` | Unit: ordem update → delete → 422; update com 0 linhas → 409 sem delete; falha do `add` → compensação + 503; `InvalidMultipartPartsError` → 400 (mocks) | `src/videos/videos.service.spec.ts` |
| `VideosService.complete` | Integration: MinIO + Redis + Postgres reais — sucesso enfileira `{id}-1`; `not-video.pdf` → `failed` + `INVALID_CONTENT` e objeto apagado; tamanho divergente → `INVALID_SIZE` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.11 (assinatura), SI-03.14, SI-03.15 (sessão de upload)

**Acceptance criteria:**

- Complete com as partes corretas de `h264-aac.mp4` retorna sucesso; o vídeo fica `processing`, `processing_attempt = 1`, `size_bytes` = tamanho real, e o job `{id}-1` existe na fila `video-processing`.
- Complete de `not-video.pdf` retorna `422` com `error: "INVALID_CONTENT"`; o vídeo fica `failed` + `INVALID_CONTENT`, o original é apagado e nenhum job é criado.
- Complete com tamanho real diferente do `sizeBytes` declarado retorna `422` com `error: "INVALID_SIZE"`; o vídeo fica `failed` + `INVALID_SIZE`.
- Complete de `vp9-opus.webm` declarado como `video/mp4` é aceito (a assinatura não precisa coincidir com o MIME declarado).
- Complete com um `etag` errado retorna `400` com `error: "INVALID_UPLOAD_PARTS"` e o vídeo continua `draft`.
- Um segundo complete depois de um complete bem-sucedido retorna `409` com `error: "VIDEO_NOT_IN_UPLOAD"`.
- Com o Redis indisponível no `add`, retorna `503` com `error: "QUEUE_UNAVAILABLE"`; o vídeo fica `failed` + `PROCESSING_ERROR` e o original continua no storage.
- Complete com multipart abortado, vídeo `draft` e original ausente retorna `410` com `error: "UPLOAD_EXPIRED"` e o vídeo continua `draft`.
- Complete de vídeo de outro canal retorna `404`.

---

### SI-03.17 — Endpoint POST /videos/:slug/reprocess

**Route:** POST /videos/:slug/reprocess _(path e método propostos — pendência PB-1)_
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (só `failed` + `PROCESSING_ERROR`)

**Description:** Permite ao dono reprocessar um vídeo que falhou por causa transitória, sem reenviar bytes, com idempotência sob concorrência e compensação de fila.

**Technical actions:**

1. Criar `VideosService.reprocess(userId, slug)`: `findOwnedBySlug` → `toProcessingFromFailed(id)` (0 linhas → `VideoNotReprocessableException`) → `enqueue(id, attempt)` com o `processing_attempt` incrementado; se o `add` falhar → `compensateEnqueueFailure(id)` (restaura `failed` + `PROCESSING_ERROR`, contador não revertido) e `QueueUnavailableException` (per `phase-03-videos/TD-12`, revisões AMB-12/AMB-13/AMB-14; `phase-03-videos/TD-11`, transição 5).
2. Adicionar a rota ao `VideosController` com `@HttpCode(202)` e `@ApiOperation` / `@ApiResponse` (202, 401, 404, 409, 503) (per `phase-03-videos/TD-12` revisão AMB-12; `openapi-docs-nestjs/TD-01` revisão). Corpo do 202: pendência PB-2.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.reprocess` | Unit: 0 linhas → 409; falha do `add` → compensação sem reverter o contador + 503 (mocks) | `src/videos/videos.service.spec.ts` |
| `VideosService.reprocess` | Integration: `failed` + `PROCESSING_ERROR` → `processing`, contador `n + 1`, job `{id}-{n+1}` criado com o job antigo retido | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.10, SI-03.12 (`VideosController`)

**Acceptance criteria:**

- Reprocessar um vídeo `failed` + `PROCESSING_ERROR` com `processing_attempt = 1` retorna `202`; o vídeo fica `processing`, `processing_error_code = NULL`, `processing_attempt = 2`, e o job `{id}-2` existe na fila mesmo com o job `{id}-1` retido como falho.
- Reprocessar um vídeo `failed` com `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT` ou `NO_VIDEO_STREAM` retorna `409` com `error: "VIDEO_NOT_REPROCESSABLE"`.
- Reprocessar um vídeo `draft`, `processing` ou `ready` retorna `409` com `error: "VIDEO_NOT_REPROCESSABLE"`.
- Duas chamadas concorrentes de reprocessamento: uma retorna `202` e a outra `409` `VIDEO_NOT_REPROCESSABLE`.
- Com o Redis indisponível no `add`, retorna `503` com `error: "QUEUE_UNAVAILABLE"`; o vídeo volta a `failed` + `PROCESSING_ERROR` com `processing_attempt` mantido, e o reprocessamento seguinte enfileira `{id}-{n+1}`.
- Reprocessar vídeo de outro canal retorna `404`.

---

### SI-03.18 — Endpoint GET /videos/:slug/playback (URL de streaming)

**Route:** GET /videos/:slug/playback _(path e método propostos — pendência PB-1)_
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (só `ready`)

**Description:** Entrega ao dono uma URL pré-assinada de curta duração do `playback.mp4`, que o player consome com requisições `Range`.

**Technical actions:**

1. Criar `VideosService.getPlaybackUrl(userId, slug)`: `findOwnedBySlug` → fora de `ready` → `VideoNotReadyException` → `presignDeliveryUrl(playback_key)` (presigner público, `expiresIn` = `DELIVERY_URL_TTL_SECONDS`) (per `phase-03-videos/TD-10` + revisões; `phase-03-videos/TD-09`; `phase-03-videos/TD-04`, revisão AMB-8).
2. Criar o DTO de resposta e a rota no `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409), documentando a regra "403 por expiração → pedir nova URL" na descrição da operação (per `phase-03-videos/TD-10`; `openapi-docs-nestjs/TD-01` revisão). Nome do campo da URL: pendência PB-2.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getPlaybackUrl` | Integration: vídeo `ready` com `playback.mp4` no MinIO — `Range` na URL via helper → 206; vídeo não `ready` → `VideoNotReadyException` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.10, SI-03.12 (`VideosController`)

**Acceptance criteria:**

- Para vídeo `ready` do dono, `GET /videos/{slug}/playback` retorna `200` com uma URL de host `S3_PUBLIC_ENDPOINT` e `X-Amz-Expires` igual a `DELIVERY_URL_TTL_SECONDS`.
- Um `GET` com `Range: bytes=0-1023` nessa URL responde `206 Partial Content` com `Content-Type: video/mp4`.
- Para vídeo do dono em `draft`, `processing` ou `failed`, retorna `409` com `error: "VIDEO_NOT_READY"`.
- Para vídeo de outro canal, retorna `404`; sem token, `401`.

---

### SI-03.19 — Endpoint GET /videos/:slug/download (URL de download)

**Route:** GET /videos/:slug/download _(path e método propostos — pendência PB-1)_
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner (só `ready`)

**Description:** Entrega ao dono uma URL pré-assinada que baixa o `playback.mp4` normalizado como anexo nomeado pelo slug.

**Technical actions:**

1. Criar `VideosService.getDownloadUrl(userId, slug)`: `findOwnedBySlug` → fora de `ready` → `VideoNotReadyException` → `presignDeliveryUrl(playback_key, { downloadFileName: '{slug}.mp4' })`; o original não é servido nesta fase (per `phase-03-videos/TD-10`, revisões).
2. Criar o DTO de resposta e a rota no `VideosController` com `@ApiOperation` / `@ApiResponse` (200, 401, 404, 409) (per `openapi-docs-nestjs/TD-01`, revisão). Nome do campo da URL: pendência PB-2.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getDownloadUrl` | Integration: `GET` na URL via helper traz `Content-Disposition: attachment; filename="{slug}.mp4"` e o conteúdo do `playback.mp4` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.10, SI-03.12 (`VideosController`)

**Acceptance criteria:**

- Para vídeo `ready` do dono, `GET /videos/{slug}/download` retorna `200` com uma URL de host `S3_PUBLIC_ENDPOINT` e `X-Amz-Expires` igual a `DELIVERY_URL_TTL_SECONDS`.
- Um `GET` nessa URL responde `200` com `Content-Disposition: attachment; filename="{slug}.mp4"` (slug, não o título) e o corpo do `playback.mp4`, não do original.
- Para vídeo do dono fora de `ready`, retorna `409` com `error: "VIDEO_NOT_READY"`.
- Para vídeo de outro canal, retorna `404`; sem token, `401`.

---

### SI-03.20 — Regenerar openapi.json com os endpoints de vídeo

**Description:** Mantém o `openapi.json` commitado alinhado ao contrato de vídeo que o frontend vai consumir numa fase futura.

**Technical actions:**

1. Rodar `npm run openapi:export` (dentro do container) e commitar o `openapi.json` atualizado com as operações de `/videos` (per `openapi-docs-nestjs/TD-02`).
2. Conferir que toda resposta de erro das operações de vídeo referencia `ApiErrorEnvelope` (per `openapi-docs-nestjs/TD-01`, revisão; `phase-02-auth/TD-07`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `openapi-export` | Integration: documento exportado contém as operações de `/videos` com os status codes do `### API Contracts` | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.12, SI-03.13, SI-03.14, SI-03.15, SI-03.16, SI-03.17, SI-03.18, SI-03.19

**Acceptance criteria:**

- O `openapi.json` commitado contém as oito operações de vídeo do `### API Contracts`, cada uma com os status de sucesso e de erro listados.
- As respostas de erro dessas operações referenciam o schema `ApiErrorEnvelope`.
- Com `SWAGGER_ENABLED=true`, a UI do Swagger lista as operações de vídeo.

---

### SI-03.21 — Criar topologia do worker: entrypoint, WorkerModule e container

**Description:** Cria o processo separado do worker no mesmo codebase, com container próprio no Compose e volume de scratch limpo no boot.

**Technical actions:**

1. Criar `src/worker/main.ts` — `NestFactory.createApplicationContext(WorkerModule)` (sem servidor HTTP) e os scripts npm de start do worker (dev e compilado) em `package.json` (per `phase-03-videos/TD-06`).
2. Criar `src/worker/worker.module.ts` — `ConfigModule` com o mesmo `envValidationSchema`, `TypeOrmModule.forRootAsync` com o mesmo `databaseConfig`, `TypeOrmModule.forFeature([Video])`, `StorageModule` e `BullModule` (raiz + `registerQueue('video-processing')`) (per `phase-03-videos/TD-06`; `phase-01-configuracao-base/TD-01`, `phase-01-configuracao-base/TD-03`; library-refs `@nestjs/bullmq`).
3. Criar `src/worker/scratch-dir.ts` — `cleanScratchRoot(root)` esvazia `WORKER_SCRATCH_DIR` no bootstrap do worker (per `phase-03-videos/TD-15`, revisão AMB-15).
4. Adicionar ao `compose.yaml` o serviço `video-worker` com a imagem de `Dockerfile.dev` (que tem ffmpeg), comando de start do worker, volume nomeado de scratch montado em `WORKER_SCRATCH_DIR`, e `depends_on` `db` (`service_healthy`), `redis` (`service_healthy`) e `storage-init` (`service_completed_successfully`) (per `phase-03-videos/TD-06`; `phase-03-videos/TD-05` revisão; `phase-03-videos/TD-15`). Caminho do scratch: pendência PB-8; imagem de produção do worker: pendência PB-11.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilation test | `src/worker/worker.module.spec.ts` |
| `cleanScratchRoot` | Unit: diretório temporário com arquivos e subdiretórios fica vazio; diretório ausente não falha | `src/worker/scratch-dir.spec.ts` |

**Dependencies:** SI-03.3 (`storage-init`), SI-03.5 (entidade), SI-03.8 (`StorageModule`), SI-03.9 (fila)

**Acceptance criteria:**

- `docker compose up -d` inicia `video-worker` só depois de `db` e `redis` saudáveis e de `storage-init` concluído com código 0.
- `docker compose exec video-worker ffprobe -version` termina com código 0.
- Arquivos deixados no volume de scratch antes de um restart do `video-worker` não existem mais depois do boot.
- O processo do worker não abre porta HTTP.

---

### SI-03.22 — Implementar ffprobe/ffmpeg do worker (probe, aceitação, thumbnail e playback)

**Description:** Encapsula as três invocações do FFmpeg desta fase — probe, thumbnail e normalização do playback — sobre URL HTTP com `Range`, mais a regra de aceitação do ffprobe.

**Technical actions:**

1. Criar `src/worker/media/ffprobe.ts` — `probe(url)` via `execFile` assíncrono de `ffprobe` (JSON de format + streams) → `{ formatName, durationSeconds, width, height, videoCodec, audioCodec, bitRate }`; entrada é URL, nunca `pipe:0` (per `phase-03-videos/TD-07` + revisão AMB-8; `phase-03-videos/TD-11`, revisão AMB-4). Classificação de ffprobe sem saída válida: pendência PB-14.
2. Criar `src/worker/media/acceptance.ts` — `evaluate(probe)` → aceito, `UNSUPPORTED_FORMAT` (`format_name` ∉ {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`}) ou `NO_VIDEO_STREAM` (sem stream de vídeo ou `duration` ≤ 0); codecs não são restringidos (per `phase-03-videos/TD-13`; `phase-03-videos/TD-11`, revisão AMB-7).
3. Criar `src/worker/media/ffmpeg.ts` — `extractThumbnail(url, durationSeconds, outPath)`: `-ss` em 10% da duração **antes** de `-i` (primeiro frame se duração < 1 s), saída JPEG com largura máxima de 1280 px, proporção mantida e sem upscale (per `phase-03-videos/TD-07`, revisão do thumbnail).
4. Adicionar `normalizePlayback(url, probe, outPath)` — remux (`-c copy`) quando vídeo = H.264 e áudio = AAC ou ausente; senão transcode `libx264 -preset veryfast -crf 23` + AAC 128 kbps; sempre `-movflags +faststart`; vídeo sem áudio continua sem áudio (per `phase-03-videos/TD-09` + revisão).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `evaluate` | Unit: aceito / `UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM` | `src/worker/media/acceptance.spec.ts` |
| `probe` | Integration: ffprobe real sobre URL interna pré-assinada dos fixtures no MinIO | `src/worker/media/ffprobe.integration-spec.ts` |
| `extractThumbnail`, `normalizePlayback` | Integration: ffmpeg real — remux de `h264-aac.mp4`, transcode de `vp9-opus.webm`, thumbnail JPEG decodificável | `src/worker/media/ffmpeg.integration-spec.ts` |

**Dependencies:** SI-03.4 (fixtures), SI-03.8 (`presignInternalReadUrl`)

**Acceptance criteria:**

- `probe` de `h264-aac.mp4` devolve duração 2 s ± 0,1 s, 320×180, `h264`, `aac` e `formatName` `mov,mp4,m4a,3gp,3g2,mj2`.
- `evaluate` rejeita `audio-only.m4a` com `NO_VIDEO_STREAM` e `image.jpg` com `UNSUPPORTED_FORMAT`.
- `normalizePlayback` de `h264-aac.mp4` (sem faststart) gera MP4 H.264/AAC com o átomo `moov` antes do `mdat`, sem reencodar.
- `normalizePlayback` de `vp9-opus.webm` gera MP4 H.264/AAC com `+faststart` e mesma duração ± 0,1 s.
- `extractThumbnail` gera um JPEG decodificável de 320 px de largura para os fixtures (sem upscale) e nunca acima de 1280 px.

---

### SI-03.23 — Implementar VideoProcessor (consumo do job, saídas e transições finais)

**Description:** Consome o job `process` no worker, gera e sobe thumbnail e playback e fecha a máquina de estados, ignorando jobs fantasmas ou de tentativas antigas.

**Technical actions:**

1. Criar `src/worker/video.processor.ts` — `@Processor('video-processing')` com `lockDuration` padrão e `maxStalledCount: 1` explícito; `@OnWorkerEvent('stalled')` registra em log. Registrar o provider **só** no `WorkerModule` (per `phase-03-videos/TD-15`, revisão AMB-15; `phase-03-videos/TD-06`; library-refs `@nestjs/bullmq`).
2. Guarda de início em `process(job)`: reler o vídeo; se não estiver em `processing` ou se `processing_attempt ≠ job.data.attempt`, logar e retornar com sucesso sem escrever nada. Depois da guarda, criar `{WORKER_SCRATCH_DIR}/{videoId}-{attempt}/` e removê-lo em `finally` (per `phase-03-videos/TD-15`, revisões AMB-14/AMB-15).
3. Pipeline: `presignInternalReadUrl(original_key)` → `probe` → `evaluate`; rejeição → `toFailedFromProcessing(id, attempt, code)` → `deleteObject(original_key)` → `throw new UnrecoverableError(...)` (sem retry) (per `phase-03-videos/TD-13`; `phase-03-videos/TD-12`; library-refs `bullmq`).
4. Aceito → `extractThumbnail` e `normalizePlayback` no scratch → `uploadFile` de `thumbnail.jpg` (`image/jpeg`) e `playback.mp4` (`video/mp4`) nas chaves `videos/{videoUuid}/…` → só então `toReady(id, attempt, metadata, { playback_key, thumbnail_key })`; 0 linhas → descartar e só logar (per `phase-03-videos/TD-15` + revisão AMB-14; `phase-03-videos/TD-03`, revisão; `phase-03-videos/TD-11`, revisão AMB-4).
5. Erro transitório: relançar para o retry do BullMQ; na última tentativa (`job.attemptsMade + 1 >= job.opts.attempts`), `toFailedFromProcessing(id, attempt, 'PROCESSING_ERROR')` antes de relançar; detalhes técnicos só no log do worker (per `phase-03-videos/TD-12`; `phase-03-videos/TD-11`, revisão AMB-7).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit: guarda (status e tentativa) sem escrita; última tentativa → `PROCESSING_ERROR`; update com 0 linhas não lança; scratch removido em `finally` (mocks) | `src/worker/video.processor.spec.ts` |
| `VideoProcessor` | Integration: Postgres + MinIO + ffmpeg reais — `h264-aac.mp4` → `ready` com metadados e chaves; `audio-only.m4a` → `failed` + `NO_VIDEO_STREAM` e original apagado | `src/worker/video.processor.integration-spec.ts` |
| `WorkerModule` / `AppModule` | Unit: `VideoProcessor` resolvível no `WorkerModule` e ausente do `AppModule` | `src/worker/worker.module.spec.ts` |

**Dependencies:** SI-03.10 (`VideoStateRepository`), SI-03.21 (worker), SI-03.22 (ffprobe/ffmpeg)

**Acceptance criteria:**

- Um job `{id}-1` para vídeo `processing` com `processing_attempt = 1` e original `h264-aac.mp4` deixa o vídeo `ready` com `duration_seconds` ≈ 2, `width = 320`, `height = 180`, `video_codec = h264`, `audio_codec = aac`, `playback_key` e `thumbnail_key` preenchidos.
- Após esse job, `videos/{id}/playback.mp4` existe com `ContentType: video/mp4` e `videos/{id}/thumbnail.jpg` com `ContentType: image/jpeg`.
- Um job com original `audio-only.m4a` deixa o vídeo `failed` + `NO_VIDEO_STREAM`, apaga o original e termina sem novas tentativas; com `image.jpg`, `failed` + `UNSUPPORTED_FORMAT`.
- Um job com `attempt = 1` para vídeo com `processing_attempt = 2`, ou para vídeo `ready`, termina com sucesso sem alterar o vídeo nem o storage.
- Um erro transitório em todas as 3 tentativas deixa o vídeo `failed` + `PROCESSING_ERROR` após a terceira, e o vídeo passa a ser aceito pelo reprocessamento.
- Depois de cada job (sucesso ou falha), o diretório `{WORKER_SCRATCH_DIR}/{id}-{attempt}/` não existe.
- Com apenas o `nestjs-api` em execução (sem `video-worker`), um job enfileirado permanece em espera.

---

### SI-03.24 — E2E do pipeline completo (upload → processamento → streaming e download)

**Description:** Prova ponta a ponta os entregáveis da fase com arquivos pequenos: upload direto ao storage, processamento automático, streaming com `Range` e download, mais uma rejeição de conteúdo.

**Technical actions:**

1. Criar `test/videos-pipeline.e2e-spec.ts` com o caminho feliz: `POST /videos` → URLs de partes → `PUT` das partes **direto ao MinIO** pelo helper de URL pré-assinada → complete → `VideoProcessor` do `WorkerModule` consome o job no mesmo processo de teste → polling de `GET /videos/:slug` até `ready` → URL de playback com `Range` → `206` → URL de download com `Content-Disposition` (per `phase-03-videos/TD-14`, item 4 e revisão IC-1; `phase-03-videos/TD-02`, revisão AMB-5; `phase-03-videos/TD-10`, revisão AMB-2).
2. Adicionar o caso de rejeição: upload de `not-video.pdf` → complete `422` `INVALID_CONTENT` → `GET /videos/:slug` com `failed` + `INVALID_CONTENT` (per `phase-03-videos/TD-14`, item 4; `phase-03-videos/TD-13`).
3. Isolamento: bucket de teste, `prefix` BullMQ único com `obliterate` no `beforeEach` e `cleanAllTables` (per `phase-03-videos/TD-14`, item 3).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| pipeline de vídeo (API + worker) | E2E: caminho feliz + rejeição `INVALID_CONTENT` | `test/videos-pipeline.e2e-spec.ts` |

**Dependencies:** SI-03.20 (endpoints completos), SI-03.23 (worker)

**Acceptance criteria:**

- O fluxo completo com `h264-aac.mp4` termina com `GET /videos/{slug}` retornando `processingStatus: "ready"` e metadados preenchidos.
- A URL de playback desse vídeo responde `206 Partial Content` a um `GET` com `Range`.
- A URL de download desse vídeo responde com `Content-Disposition: attachment; filename="{slug}.mp4"`.
- Nenhuma requisição à API carrega os bytes do vídeo: as partes chegam ao storage só pelas URLs pré-assinadas.
- O fluxo com `not-video.pdf` termina com o complete retornando `422` `INVALID_CONTENT` e `GET /videos/{slug}` com `processingStatus: "failed"` e `processingErrorCode: "INVALID_CONTENT"`.

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos`. A entidade dona do conteúdo é o `Channel` do usuário autenticado (per `phase-03-videos/TD-02`, revisão AMB-3). `Video` e os enums de status vivem num único lugar do codebase, compartilhados por API e worker (per `phase-03-videos/TD-06`).

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK — gerado **na aplicação** (`crypto.randomUUID()`) antes do insert e reutilizado em todas as tentativas do loop de colisão de slug; sem default no banco (per `phase-03-videos/TD-03` revisão; nota não bloqueante da validação, iteração 15) |
| slug | varchar(11) | unique, not null — 11 caracteres base64url aleatórios, gerado ao criar o rascunho; violação de unique → novo slug e nova tentativa (per `phase-03-videos/TD-08`) |
| channel_id | uuid | FK → `channels.id`, not null — canal do usuário autenticado (relação 1:1 de phase-02-auth) (per `phase-03-videos/TD-02`, revisão AMB-3) |
| title | varchar(100) | not null — 1–100 caracteres (per `phase-03-videos/TD-02`, revisão AMB-3) |
| processing_status | enum (`draft`, `processing`, `ready`, `failed`) | not null, default `draft` (per `phase-03-videos/TD-11`, revisão de enum) |
| processing_error_code | varchar | nullable — preenchido **apenas** quando `processing_status = failed` e limpo ao voltar para `processing`; conjunto fechado `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`, `PROCESSING_ERROR` (per `phase-03-videos/TD-11`, revisões AMB-7 e IC-3) |
| processing_attempt | integer | not null, default `0` — incrementado no **mesmo** update condicional que leva o vídeo a `processing` (complete → `1`; cada reprocessamento → `n + 1`); nunca revertido pela compensação de enqueue (per `phase-03-videos/TD-12`, revisões AMB-12/AMB-13/AMB-14) |
| upload_id | varchar | not null — `UploadId` do multipart criado no initiate, usado por `ListParts` / `CompleteMultipartUpload` ("`uploadId` guardado no vídeo", per `phase-03-videos/TD-02`, revisão AMB-10). _Nome da coluna não fixado em TD — pendência PB-5._ |
| original_key | varchar | not null — `videos/{videoUuid}/original`, gravada ao criar o rascunho (per `phase-03-videos/TD-03`, revisão) |
| playback_key | varchar | nullable — `videos/{videoUuid}/playback.mp4`, gravada pelo worker no update condicional `processing → ready` (per `phase-03-videos/TD-03`, revisão) |
| thumbnail_key | varchar | nullable — `videos/{videoUuid}/thumbnail.jpg`, gravada no mesmo update condicional `processing → ready` (per `phase-03-videos/TD-03`, revisão) |
| size_bytes | bigint | tamanho **real** lido no `HeadObject` do complete, não o declarado (per `phase-03-videos/TD-02` revisão IC-3; `phase-03-videos/TD-11` revisão IC-3). _Onde o `sizeBytes` declarado no initiate fica guardado até o complete — e, por consequência, a nulabilidade desta coluna em `draft` — não está definido: pendência PB-4._ |
| duration_seconds | decimal | nullable — gravado pelo worker na transição para `ready` (per `phase-03-videos/TD-11`, revisão AMB-4) |
| width | integer | nullable — idem |
| height | integer | nullable — idem |
| video_codec | varchar | nullable — idem |
| audio_codec | varchar | nullable — nulo também em vídeo sem faixa de áudio (per `phase-03-videos/TD-11`, revisão AMB-4) |
| container_format | varchar | nullable — idem `duration_seconds` |
| bit_rate | bigint | nullable (per `phase-03-videos/TD-11`, revisão AMB-4) |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now(), atualizado a cada update |

**Relations:** `Channel` has many `Video` (one-to-many, via `channel_id`)
**Indexes:** unique on `slug`; index on `channel_id`

**Máquina de estados de `processing_status`** (per `phase-03-videos/TD-11`, revisões IC-2 e IC-3). Toda transição é um update condicional (`WHERE` no estado de origem); qualquer outra transição é inválida.

| # | Transição | Gatilho | Guarda do update condicional | Efeitos no mesmo update |
|---|-----------|---------|------------------------------|-------------------------|
| 1 | `draft → processing` | complete com tamanho e assinatura válidos | `processing_status = 'draft'` | `processing_attempt = processing_attempt + 1`; `size_bytes` = tamanho real |
| 2 | `draft → failed` | rejeição no complete (`INVALID_SIZE` ou `INVALID_CONTENT`) | `processing_status = 'draft'` | `processing_error_code` = código; `size_bytes` = tamanho real |
| 3 | `processing → ready` | worker concluiu | `processing_status = 'processing' AND processing_attempt = n` | metadados (revisão AMB-4) + `playback_key` + `thumbnail_key` |
| 4 | `processing → failed` | worker: erro permanente do ffprobe (`UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM`) ou tentativas transitórias esgotadas (`PROCESSING_ERROR`); API: compensação de enqueue (`PROCESSING_ERROR`) | worker: `processing_status = 'processing' AND processing_attempt = n`; compensação: `processing_status = 'processing'` | `processing_error_code` = código |
| 5 | `failed → processing` | endpoint de reprocessamento | `processing_status = 'failed' AND processing_error_code = 'PROCESSING_ERROR'` | `processing_error_code = NULL`; `processing_attempt = processing_attempt + 1` |

#### Object storage layout

Bucket único e privado `S3_BUCKET`, prefixo por vídeo com o UUID interno (nunca o slug) (per `phase-03-videos/TD-03`). As chaves são lidas das colunas da linha do vídeo, não derivadas no código (per `phase-03-videos/TD-03`, revisão).

| Key | Conteúdo | Escrito por | `ContentType` |
|-----|----------|-------------|---------------|
| `videos/{videoUuid}/original` | arquivo enviado pelo cliente (multipart, partes de 64 MiB) | cliente, via URLs pré-assinadas de parte (per `phase-03-videos/TD-02`) | — |
| `videos/{videoUuid}/playback.mp4` | MP4 normalizado H.264/AAC com `+faststart` | worker, `Upload` de `@aws-sdk/lib-storage` (partes de 64 MiB, `queueSize` 4), sobrescrito em retry (per `phase-03-videos/TD-09`; `phase-03-videos/TD-15`) | `video/mp4` |
| `videos/{videoUuid}/thumbnail.jpg` | JPEG com largura máxima de 1280 px (proporção mantida, sem upscale), frame em 10% da duração (primeiro frame se duração < 1 s) | worker (per `phase-03-videos/TD-07`, revisão; `phase-03-videos/TD-15`) | `image/jpeg` |

**Bucket:** sem configuração de CORS nesta fase (per `phase-03-videos/TD-02`, revisão de CORS diferido). Criado localmente pelo serviço one-shot `storage-init`; a aplicação nunca cria buckets nem aplica regras de lifecycle (per `phase-03-videos/TD-05`, revisão; `phase-03-videos/TD-12`, revisões). Expiração de multipart incompleto: produção = regra `AbortIncompleteMultipartUpload` de 2 dias, responsabilidade da infraestrutura; local = `MINIO_API_STALE_UPLOADS_EXPIRY=48h` no serviço MinIO (per `phase-03-videos/TD-12`, revisões).

### API Contracts

Todos os endpoints exigem `Authorization: Bearer <access_token>` (guard JWT global de phase-02-auth) e respondem erros no envelope `{ statusCode, error, message }` (per `phase-02-auth/TD-07`). Nenhum endpoint recebe os bytes do vídeo: initiate, URLs de partes, listagem e complete trafegam só metadados, com custo independente do tamanho do arquivo (per `phase-03-videos/TD-02`, revisão AMB-5). Cada endpoint é documentado com decoradores explícitos do `@nestjs/swagger` (`@ApiOperation`, `@ApiResponse` por status, incluindo o envelope de erro) (per `openapi-docs-nestjs/TD-01`, revisão).

> _Paths: `/videos` (recurso plural) segue a convenção de módulo por domínio do `nestjs-project/CLAUDE.md`, e `/videos/:slug` usa o identificador único fixado por `phase-03-videos/TD-11` (revisão AMB-9) e `phase-03-videos/TD-08`. Os paths e métodos dos sub-recursos (`/upload/parts`, `/upload/part-urls`, `/upload/complete`, `/reprocess`, `/playback`, `/download`) são **propostos** por convenção de sub-recurso e **não estão fixados em nenhum TD** — pendência PB-1._

#### POST /videos (SI-03.12)

Inicia o upload: pré-cadastra o vídeo como `draft` no canal do usuário e cria o multipart upload no storage (per `phase-03-videos/TD-02` + revisão AMB-3; `phase-03-videos/TD-11`; `phase-03-videos/TD-08`).

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer token

**Request body:**
- title: string, required — 1–100 caracteres
- fileName: string, required — extensão ∈ `.mp4 .m4v .mov .webm .mkv`
- contentType: string, required — ∈ `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`
- sizeBytes: integer, required — `1 ≤ sizeBytes ≤ 10737418240` (10 GiB)

**Response 201:** _undetermined — os campos da resposta não estão fixados nos TDs (pendência PB-2)._ Os TDs implicam que o cliente precisa receber o `slug` (a URL existe desde o início do upload, per `phase-03-videos/TD-08`) e o `partSize` fixo de 64 MiB = 67108864 bytes (per `phase-03-videos/TD-02`) para fatiar o arquivo.

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido — inclusive `sizeBytes` = 10737418241 (10 GiB + 1 byte), `contentType` ou extensão fora da allowlist, `title` vazio ou com mais de 100 caracteres
- 401: sem token Bearer válido

---

#### GET /videos/:slug (SI-03.13)

Leitura do status pelo dono (per `phase-03-videos/TD-11`, revisão AMB-9). Sem listagem nesta fase.

**Request headers:**
- Authorization: Bearer token

**Response 200:**
- id: string (uuid)
- slug: string
- title: string
- processingStatus: `draft` | `processing` | `ready` | `failed`
- processingErrorCode: string — presente só quando `processingStatus = failed`
- durationSeconds, width, height, videoCodec, audioCodec, containerFormat, bitRate, sizeBytes — presentes só quando `processingStatus = ready`
- createdAt, updatedAt: string (ISO-8601)

**Error responses:**
- 404 _(código de domínio não fixado — pendência PB-3)_: vídeo inexistente ou de outro canal (não revela existência)
- 401: sem token Bearer válido

---

#### GET /videos/:slug/upload/parts (SI-03.14)

_Path e método propostos — pendência PB-1._ Lista as partes já gravadas no storage via `ListParts` sobre o `upload_id` do vídeo; disponível só em `draft`. Permite retomar o upload sem estado no cliente (per `phase-03-videos/TD-02`, revisão AMB-10).

**Request headers:**
- Authorization: Bearer token

**Response 200:** lista de partes com `partNumber`, `etag` e o tamanho da parte — _nome do campo de tamanho e envelope da lista não fixados (pendência PB-2)._

**Error responses:**
- 404 _(código pendente — PB-3)_: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_IN_UPLOAD: vídeo fora de `draft`, ou `NoSuchUpload` resolvido como consumido (ver "Resolução de `NoSuchUpload`" abaixo)
- 410 UPLOAD_EXPIRED: `NoSuchUpload`, vídeo ainda em `draft` e original ausente; vídeo permanece `draft`
- 401: sem token Bearer válido

---

#### POST /videos/:slug/upload/part-urls (SI-03.15)

_Path e método propostos — pendência PB-1._ Emite URLs pré-assinadas de `UploadPart` para as partes pedidas, assinadas com o presigner **público** (`S3_PUBLIC_ENDPOINT`), re-solicitáveis na retomada (per `phase-03-videos/TD-02`; `phase-03-videos/TD-04`, revisão AMB-8).

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer token

**Request body:** _undetermined — o TD fixa que o cliente pede URLs "só para as partes que faltam" (revisão AMB-10), mas não nomeia o campo nem o tamanho máximo do lote (pendência PB-2)._ Cada número de parte está em 1–10000 (limite do S3, per `phase-03-videos/TD-02`).

**Response 200:** _undetermined — para cada parte pedida, o número da parte e a URL pré-assinada; nomes de campo não fixados (pendência PB-2); validade "curta (ex.: 1 h)" sem valor nem variável de ambiente fixados (pendência PB-6)._

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido
- 404 _(código pendente — PB-3)_: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_IN_UPLOAD: vídeo fora de `draft`
- 409 VIDEO_NOT_IN_UPLOAD / 410 UPLOAD_EXPIRED: regra de `NoSuchUpload` — _aplicável só se o endpoint consultar o S3 antes de assinar; `getSignedUrl` assina localmente e não chama o S3 (pendência PB-7)_
- 401: sem token Bearer válido

---

#### POST /videos/:slug/upload/complete (SI-03.16)

_Path e método propostos — pendência PB-1._ Conclui o upload. Ordem fixa: `CompleteMultipartUpload` → `HeadObject` (`original_key`) → assinatura (primeiros 4 KB, `GetObject` com `Range: bytes=0-4095`) → update condicional → `add` do job (per `phase-03-videos/TD-02` revisões IC-3/AMB-11/IC-5/IC-6; `phase-03-videos/TD-01` revisão IC-4; `phase-03-videos/TD-13` + revisão).

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer token

**Request body:**
- parts: array, required, não vazio — `[{ partNumber, etag }]`
  - partNumber: integer, required — 1–10000
  - etag: string, required, não vazia

**Response {2xx}:** _undetermined — status de sucesso e corpo não fixados (pendência PB-2)._ Efeito: transição (1) `draft → processing`, `processing_attempt` incrementado, `size_bytes` real gravado, job `{videoId}-{n}` enfileirado.

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido
- 400 INVALID_UPLOAD_PARTS: S3 rejeita `parts[]` (`InvalidPart` / `InvalidPartOrder`); vídeo permanece `draft` e o cliente pode corrigir a lista
- 404 _(código pendente — PB-3)_: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_IN_UPLOAD: vídeo fora de `draft` (inclusive o perdedor de dois completes concorrentes) ou `NoSuchUpload` resolvido como consumido
- 410 UPLOAD_EXPIRED: `NoSuchUpload`, vídeo ainda em `draft` e original ausente; vídeo permanece `draft`
- 422 INVALID_SIZE: tamanho real > 10 GiB ou ≠ `sizeBytes` declarado no initiate
- 422 INVALID_CONTENT: assinatura dos primeiros 4 KB não é ISO-BMFF nem Matroska/WebM (não precisa coincidir com o `contentType` declarado)
- 503 QUEUE_UNAVAILABLE: `add` do job falhou; vídeo compensado para `failed` + `PROCESSING_ERROR` (reprocessável, sem reenvio de bytes)
- 401: sem token Bearer válido

**Rejeição no complete (`INVALID_SIZE` / `INVALID_CONTENT`)** — ordem: (1) update condicional `draft → failed` com o código e o `size_bytes` real → (2) `DeleteObject` em `original_key` → (3) resposta 422. Nenhum job é enfileirado. Se o update condicional afetar 0 linhas, outro complete já arbitrou a corrida → 409 `VIDEO_NOT_IN_UPLOAD`, sem apagar o objeto (per `phase-03-videos/TD-11` revisão IC-3; ordem update → delete → 422 conforme nota não bloqueante da validação, iteração 14).

**Resolução de `NoSuchUpload`** (complete, listagem de partes e URLs de partes) — reler o vídeo: fora de `draft` → 409 `VIDEO_NOT_IN_UPLOAD`; ainda `draft` → `HeadObject` em `original_key`: objeto existe → 409 `VIDEO_NOT_IN_UPLOAD`; não existe → 410 `UPLOAD_EXPIRED`, vídeo continua `draft` (per `phase-03-videos/TD-02`, revisões IC-5/IC-6).

---

#### POST /videos/:slug/reprocess (SI-03.17)

_Path e método propostos — pendência PB-1._ Reprocessa um vídeo `failed` com `PROCESSING_ERROR` (per `phase-03-videos/TD-12`, revisões AMB-12/AMB-13/AMB-14; `phase-03-videos/TD-11` transição (5)).

**Request headers:**
- Authorization: Bearer token

**Response 202:** Accepted. Efeito: transição (5) `failed → processing` (update condicional), `processing_error_code = NULL`, `processing_attempt` incrementado; job `{videoId}-{n}` enfileirado. _Corpo da resposta não fixado (pendência PB-2)._

**Error responses:**
- 404 _(código pendente — PB-3)_: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_REPROCESSABLE: qualquer estado diferente de `failed` + `PROCESSING_ERROR`, inclusive a segunda chamada concorrente (update condicional afeta 0 linhas)
- 503 QUEUE_UNAVAILABLE: `add` falhou; compensação `processing → failed` + `PROCESSING_ERROR` (contador não revertido)
- 401: sem token Bearer válido

---

#### GET /videos/:slug/playback (SI-03.18)

_Path e método propostos — pendência PB-1._ Devolve a URL pré-assinada de streaming do `playback_key` (`GetObject`, presigner **público**, `expiresIn` = `DELIVERY_URL_TTL_SECONDS` — inteiro positivo, padrão `3600`, máximo `604800` pelo limite de 7 dias do SigV4, nota não bloqueante da validação, iteração 16). `Range` na URL → `206 Partial Content`. Regra do cliente: 403 por expiração → pedir nova URL (per `phase-03-videos/TD-10` + revisões; `phase-03-videos/TD-09`; `phase-03-videos/TD-04` revisão AMB-8).

**Request headers:**
- Authorization: Bearer token

**Response 200:** _undetermined — a URL pré-assinada de streaming; nome do campo (e eventual expiração devolvida) não fixados (pendência PB-2)._

**Error responses:**
- 404 _(código pendente — PB-3)_: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_READY: vídeo do dono fora de `ready`
- 401: sem token Bearer válido

---

#### GET /videos/:slug/download (SI-03.19)

_Path e método propostos — pendência PB-1._ Devolve a URL pré-assinada de download do `playback.mp4` normalizado com `ResponseContentDisposition: attachment; filename="{slug}.mp4"` (slug, não o título), mesma validade `DELIVERY_URL_TTL_SECONDS`; o original não é servido nesta fase (per `phase-03-videos/TD-10`, revisões).

**Request headers:**
- Authorization: Bearer token

**Response 200:** _undetermined — a URL pré-assinada de download; nome do campo não fixado (pendência PB-2)._

**Error responses:**
- 404 _(código pendente — PB-3)_: vídeo inexistente ou de outro canal
- 409 VIDEO_NOT_READY: vídeo do dono fora de `ready`
- 401: sem token Bearer válido

---

#### Validation Rules — Upload session

- `title`: required, string, 1–100 caracteres (per `phase-03-videos/TD-02`, revisão AMB-3)
- `fileName`: required, string, extensão ∈ `.mp4 .m4v .mov .webm .mkv` (per `phase-03-videos/TD-13`) — _correspondência entre extensão e `contentType` não definida (pendência PB-10)_
- `contentType`: required, ∈ `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` (per `phase-03-videos/TD-13`)
- `sizeBytes`: required, integer, `1 ≤ sizeBytes ≤ 10737418240` (per `phase-03-videos/TD-02` revisão AMB-5; `phase-03-videos/TD-13`)
- `parts`: required, array não vazio de `{ partNumber: integer 1–10000, etag: string não vazia }` (limite de 10.000 partes do S3, per `phase-03-videos/TD-02`)
- Assinatura do container (complete, primeiros 4 KB): ISO-BMFF ou Matroska/WebM, independentemente do `contentType` declarado (per `phase-03-videos/TD-13`, revisão)

### Authorization Matrix

"Owner" = usuário autenticado cujo canal (`channels.user_id` = `sub` do JWT) é o `channel_id` do vídeo. Para não revelar existência, um usuário autenticado que não é dono recebe a mesma resposta de vídeo inexistente (404) (per `phase-03-videos/TD-10` revisão AMB-2; `phase-03-videos/TD-11` revisão AMB-9; `phase-03-videos/TD-12` revisão AMB-12). Acesso anônimo/público a vídeos depende de publicação e visibilidade (fases 04 e 05) e fica fora desta fase.

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ (401) | ✓ (vídeo criado no próprio canal) | — |
| GET /videos/:slug | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:slug/upload/parts | ✗ (401) | ✗ (404) | ✓ (só `draft`) |
| POST /videos/:slug/upload/part-urls | ✗ (401) | ✗ (404) | ✓ (só `draft`) |
| POST /videos/:slug/upload/complete | ✗ (401) | ✗ (404) | ✓ (só `draft`) |
| POST /videos/:slug/reprocess | ✗ (401) | ✗ (404) | ✓ (só `failed` + `PROCESSING_ERROR`) |
| GET /videos/:slug/playback | ✗ (401) | ✗ (404) | ✓ (só `ready`) |
| GET /videos/:slug/download | ✗ (401) | ✗ (404) | ✓ (só `ready`) |

### Error Catalog

Envelope herdado: `{ statusCode, error, message }` (per `phase-02-auth/TD-07`). Detalhes técnicos de falha do processamento vão só para o log do worker, nunca para a API (per `phase-03-videos/TD-11`, revisão AMB-7).

#### HTTP error codes

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VALIDATION_ERROR | 400 | Corpo/parâmetros inválidos (herdado — `ValidationExceptionFilter`), inclusive `sizeBytes` > 10 GiB no initiate |
| INVALID_UPLOAD_PARTS | 400 | S3 rejeita `parts[]` no complete (`InvalidPart` / `InvalidPartOrder`); vídeo permanece `draft` (per `phase-03-videos/TD-02`, revisão AMB-11) |
| _pendente (PB-3)_ | 404 | Vídeo inexistente ou de outro canal, em todos os endpoints `/videos/:slug…` |
| VIDEO_NOT_IN_UPLOAD | 409 | Listagem de partes / URLs de partes / complete com vídeo fora de `draft`; segundo complete concorrente; `NoSuchUpload` resolvido como consumido (per `phase-03-videos/TD-02`, revisões AMB-11/IC-5/IC-6) |
| VIDEO_NOT_REPROCESSABLE | 409 | Reprocessamento de vídeo que não está `failed` + `PROCESSING_ERROR`, inclusive chamada concorrente perdedora (per `phase-03-videos/TD-11` revisão IC-2; `phase-03-videos/TD-12` revisão AMB-12) |
| VIDEO_NOT_READY | 409 | URL de streaming/download para vídeo do dono fora de `ready` (per `phase-03-videos/TD-10`, revisão AMB-2) |
| UPLOAD_EXPIRED | 410 | `NoSuchUpload`, vídeo ainda `draft` e original ausente; vídeo permanece `draft` (per `phase-03-videos/TD-02`, revisões AMB-11/IC-6) |
| INVALID_SIZE | 422 | Complete: tamanho real > 10 GiB ou ≠ `sizeBytes` declarado; vídeo → `failed`, objeto apagado (per `phase-03-videos/TD-02` revisão IC-3; `phase-03-videos/TD-11` revisão IC-3) |
| INVALID_CONTENT | 422 | Complete: assinatura dos primeiros 4 KB fora da allowlist; vídeo → `failed`, objeto apagado (per `phase-03-videos/TD-13`) |
| QUEUE_UNAVAILABLE | 503 | `add` do job no BullMQ falhou no complete ou no reprocessamento; vídeo compensado para `failed` + `PROCESSING_ERROR` (per `phase-03-videos/TD-01` revisões AMB-13/IC-4; `phase-03-videos/TD-12` revisão AMB-13) |

#### Persisted `processing_error_code` values

| Code | Origem | Permanente? | Reprocessável? |
|------|--------|-------------|----------------|
| INVALID_CONTENT | complete — assinatura não bate (TD-13) | sim | não |
| INVALID_SIZE | complete — tamanho real inválido (TD-02/TD-11) | sim | não |
| UNSUPPORTED_FORMAT | worker — `format_name` do ffprobe fora de {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`} (TD-13) | sim | não |
| NO_VIDEO_STREAM | worker — sem stream de vídeo ou `duration` ≤ 0 (TD-13) | sim | não |
| PROCESSING_ERROR | worker — falha transitória com 3 tentativas esgotadas (TD-12); API — compensação de enqueue (TD-01/TD-12) | não | **sim** (único) |

### Events/Messages

#### Queue `video-processing` — job `process`

**Payload:**

```json
{ "videoId": "uuid", "attempt": 1 }
```

`attempt` = `processing_attempt` do vídeo gravado no mesmo update condicional que o levou a `processing`.

**Job options:** `jobId: "{videoId}-{attempt}"` (separador `-`; o BullMQ proíbe `:` em `jobId` customizado), `attempts: 3`, `backoff: { type: 'exponential', delay: 30000 }` (30 s, 60 s); jobs falhos retidos pelo BullMQ (per `phase-03-videos/TD-12`, revisões AMB-12/AMB-14; `phase-03-videos/TD-01`).

**Producer:** `VideosService` — no complete (transição 1) e no reprocessamento (transição 5); ordem: update condicional → `add`; falha no `add` → update condicional compensatório `processing → failed` + `PROCESSING_ERROR` e 503 `QUEUE_UNAVAILABLE` (per `phase-03-videos/TD-01` revisões AMB-13/IC-4; `phase-03-videos/TD-12` revisão AMB-13)
**Consumer:** `VideoProcessor` (`@Processor('video-processing')`, registrado **só** no módulo do worker, que roda em container próprio com ffmpeg) (per `phase-03-videos/TD-06`; `phase-03-videos/TD-01`)
**Trigger:** upload concluído e validado no complete, ou reprocessamento aceito
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-01`; `phase-03-videos/TD-15` revisão AMB-15) — Redis com AOF (`appendonly yes`) e `maxmemory-policy noeviction`; worker com `lockDuration` padrão (30 s) e `maxStalledCount: 1` explícito; job stalled é reentregue e o evento `stalled` é logado. Idempotência no consumidor:

1. **Guarda de início** — antes de tocar no scratch ou no storage, reler o vídeo; se não estiver em `processing` ou se `processing_attempt ≠ attempt`, logar e concluir o job com sucesso sem escrever nada (per `phase-03-videos/TD-15`, revisão AMB-14).
2. **Scratch por job** — `{WORKER_SCRATCH_DIR}/{videoId}-{attempt}/`, criado depois da guarda e removido em `finally`; o boot do worker limpa o volume inteiro (per `phase-03-videos/TD-15`, revisão AMB-15).
3. **Pipeline** — URL de entrada pré-assinada com o presigner **interno** (`S3_ENDPOINT`) sobre `original_key`; `execFile` assíncrono de `ffprobe`/`ffmpeg` (sem `pipe:0`); aceitação ffprobe = `format_name` ∈ {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`} **e** ≥1 stream de vídeo **e** `duration > 0`; thumbnail JPEG em 10% da duração (`-ss` antes de `-i`; primeiro frame se < 1 s), largura máxima 1280 px; `playback.mp4` por remux quando vídeo = H.264 e áudio = AAC (ou sem áudio), senão transcode `libx264 -preset veryfast -crf 23` + AAC 128 kbps; sempre `-movflags +faststart`; vídeo sem áudio continua sem áudio (per `phase-03-videos/TD-07` + revisões; `phase-03-videos/TD-09` + revisão; `phase-03-videos/TD-13`; `phase-03-videos/TD-04` revisão AMB-8).
4. **Escrita** — upload de `thumbnail.jpg` e `playback.mp4` (chaves determinísticas, sobrescritas em retry) e **só então** a transição condicional (3) `processing → ready` com metadados + chaves (per `phase-03-videos/TD-15`; `phase-03-videos/TD-03` revisão).
5. **Falhas** — rejeição de conteúdo pelo ffprobe (`UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM`): `UnrecoverableError` (sem retry), transição condicional (4) com o código e remoção do original (per `phase-03-videos/TD-13`; `phase-03-videos/TD-12`); erro transitório: retry do BullMQ e, na última tentativa, transição condicional (4) com `PROCESSING_ERROR`. Update condicional final que afeta 0 linhas → resultado descartado e só logado, job termina sem erro (per `phase-03-videos/TD-15`, revisão AMB-14).

### Pendências

Itens não definidos nos TDs (`## Decisions Detail` / `## Inherited Decisions Detail` do `context.md`) nem derivados destas Technical Specifications. Não foram inventados: os SIs que dependem deles citam o ID e precisam de resolução (via `/decide`) antes ou durante o `/implement`.

| ID | Pendência | Onde impacta | Base nos TDs |
|----|-----------|--------------|--------------|
| PB-1 | Paths e métodos HTTP dos endpoints de listagem de partes, URLs de partes, complete, reprocessamento, streaming e download. Os paths desta seção são propostos por convenção de sub-recurso. | SI-03.14 a SI-03.19 | TD-02, TD-10, TD-12 descrevem os endpoints sem fixar a rota |
| PB-2 | Formato das respostas e de parte das requisições: resposta 201 do initiate; corpo da requisição e resposta das URLs de partes (campo das partes pedidas, tamanho máximo do lote); nome do campo de tamanho e envelope da listagem de partes; status de sucesso e corpo do complete; corpo do 202 do reprocessamento; nome do campo da URL (e eventual expiração devolvida) em streaming e download. | SI-03.12, SI-03.14 a SI-03.19 | TD-02 (revisões AMB-3/AMB-10), TD-10, TD-12 (revisão AMB-12 fixa só o status 202) |
| PB-3 | Código de domínio (`errorCode`) da resposta 404 "vídeo inexistente ou de outro canal". | SI-03.6, SI-03.10, SI-03.13 a SI-03.19 | TD-10 (revisão AMB-2), TD-11 (revisão AMB-9), TD-12 (revisão AMB-12) fixam só o status 404 |
| PB-4 | Persistência dos campos declarados no initiate: onde fica o `sizeBytes` declarado até a comparação do complete (e, por consequência, se `size_bytes` é nulo em `draft`); se `fileName` e `contentType` são persistidos. | SI-03.5, SI-03.12, SI-03.16 | TD-02 (revisões AMB-3/IC-3): `size_bytes` guarda o tamanho real |
| PB-5 | Nome da coluna que guarda o `uploadId` do multipart (proposto: `upload_id`). | SI-03.5 | TD-02 (revisão AMB-10): "`uploadId` guardado no vídeo" |
| PB-6 | Validade das URLs pré-assinadas de parte ("curta, ex.: 1 h") — valor definitivo e se é configurável por variável de ambiente. | SI-03.7, SI-03.15 | TD-02 (Recommendation) |
| PB-7 | Se o endpoint de URLs de partes consulta o S3 antes de assinar. `getSignedUrl` assina localmente e não produz `NoSuchUpload`, mas o TD prevê a resolução de `NoSuchUpload` (409/410) também nesse endpoint. | SI-03.15 | TD-02 (revisões IC-5/IC-6) |
| PB-8 | Valores de configuração local sem valor fixado: nome do bucket em `S3_BUCKET` (dev), caminho de `WORKER_SCRATCH_DIR`, tag exata da imagem MinIO (TD-12 cita a release de 2025-09, a conferir no smoke) e tag da imagem `amazon/aws-cli`. | SI-03.2, SI-03.3, SI-03.21 | TD-04, TD-05, TD-12, TD-15 |
| PB-9 | Follow-up fora do escopo desta fase: atualizar `testing-guide-nestjs-project` (`references/external-systems.md` → MinIO; `artifacts/future-types.md` → receita de TD-14). Registrar como tarefa separada. | — | TD-14 (Recommendation, "Follow-up") |
| PB-10 | Se a extensão do `fileName` precisa corresponder ao `contentType` declarado no initiate (cada um é validado contra a sua allowlist). | SI-03.12 | TD-13 (+ revisão, que só relaxa assinatura × MIME) |
| PB-11 | Imagens de produção da API (sem ffmpeg) e do worker (com ffmpeg do pacote da distro): o repositório só tem `Dockerfile.dev`, e nenhum TD fixa a criação dos Dockerfiles de produção nesta fase. Nesta fase o worker local usa a imagem de dev, que ganha ffmpeg. | SI-03.1, SI-03.21 | TD-06, TD-07 (Recommendation), TD-14 (Recommendation, item 1) |
| PB-12 | Validade da URL pré-assinada **interna** que o worker entrega ao ffprobe/ffmpeg. O S3 valida a expiração no início de cada requisição, e o ffmpeg faz várias requisições `Range` ao longo de um transcode que pode ser longo. | SI-03.8, SI-03.23 | TD-04 e TD-07 (revisões AMB-8) fixam só o presigner interno |
| PB-13 | Limite de tempo do `add` do job no BullMQ antes de a API considerar a fila indisponível e aplicar a compensação (o cliente Redis do BullMQ pode ficar tentando reconectar indefinidamente). | SI-03.9, SI-03.16, SI-03.17 | TD-01 (revisão AMB-13: "Redis fora do ar ou timeout"), TD-12 (revisão AMB-13) |
| PB-14 | Classificação de falha do ffprobe sem saída válida (ex.: fixture `truncated.mp4`): qual `processing_error_code` permanente usar, e como distinguir arquivo corrompido (permanente) de falha transitória de rede/storage (retry). | SI-03.22, SI-03.23 | TD-13 (Recommendation: ffprobe pega arquivo corrompido), TD-11 (revisão AMB-7: conjunto fechado), TD-14 (fixture `truncated.mp4`) |

---

## Dependency Map

```
SI-03.1 (root — libs, Redis, ffmpeg)
SI-03.2 (root — config + Joi)
SI-03.5 (root — entidade Video)
SI-03.6 (root — exceções de domínio)
SI-03.3 — depends on SI-03.1, SI-03.2 (compose/redis + chaves S3)
└── SI-03.4 — depends on SI-03.1, SI-03.2, SI-03.3 (fixtures exigem ffmpeg; helpers exigem MinIO)
    ├── SI-03.7 — depends on SI-03.2, SI-03.3, SI-03.4 (storage multipart)
    │   └── SI-03.8 — depends on SI-03.7 (objeto, entrega, upload de saídas)
    ├── SI-03.9 — depends on SI-03.1, SI-03.2, SI-03.4 (fila e produtor)
    ├── SI-03.11 — depends on SI-03.4 (assinatura usa fixtures)
    └── SI-03.22 — depends on SI-03.4, SI-03.8 (ffprobe/ffmpeg sobre URL interna)
SI-03.10 — depends on SI-03.5, SI-03.6, SI-03.8, SI-03.9 (base do VideosService)
└── SI-03.12 — depends on SI-03.10 (initiate + VideosController)
    ├── SI-03.13 — depends on SI-03.10, SI-03.12 (status do dono)
    ├── SI-03.14 — depends on SI-03.12 (listagem de partes)
    ├── SI-03.15 — depends on SI-03.12 (URLs de partes)
    │   └── SI-03.16 — depends on SI-03.11, SI-03.14, SI-03.15 (complete)
    ├── SI-03.17 — depends on SI-03.10, SI-03.12 (reprocess)
    ├── SI-03.18 — depends on SI-03.10, SI-03.12 (playback)
    └── SI-03.19 — depends on SI-03.10, SI-03.12 (download)
SI-03.20 — depends on SI-03.12 … SI-03.19 (openapi.json com todos os endpoints)
SI-03.21 — depends on SI-03.3, SI-03.5, SI-03.8, SI-03.9 (worker: entrypoint, módulo, container)
└── SI-03.23 — depends on SI-03.10, SI-03.21, SI-03.22 (VideoProcessor)
SI-03.24 — depends on SI-03.20, SI-03.23 (E2E do pipeline completo)
```

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências, Redis e ffmpeg no ambiente local
- [ ] SI-03.2 — Configurar namespaces de storage, fila e worker
- [ ] SI-03.3 — Infra: MinIO e storage-init no Compose
- [ ] SI-03.4 — Suporte de teste: fixtures de vídeo e helpers de storage e fila
- [ ] SI-03.5 — Criar entidade Video e migration da tabela videos
- [ ] SI-03.6 — Declarar exceções de domínio do catálogo de vídeo
- [ ] SI-03.7 — Criar StorageModule com clientes interno/público e operações multipart
- [ ] SI-03.8 — Estender StorageService com operações de objeto, URLs de entrega e upload de saídas
- [ ] SI-03.9 — Criar QueueModule com a fila video-processing e o produtor do job
- [ ] SI-03.10 — Implementar base do VideosService: posse, guardas da sessão de upload e transições condicionais
- [ ] SI-03.11 — Criar detector de assinatura de container
- [ ] SI-03.12 — Endpoint POST /videos (initiate)
- [ ] SI-03.13 — Endpoint GET /videos/:slug (status do dono)
- [ ] SI-03.14 — Endpoint GET /videos/:slug/upload/parts
- [ ] SI-03.15 — Endpoint POST /videos/:slug/upload/part-urls
- [ ] SI-03.16 — Endpoint POST /videos/:slug/upload/complete
- [ ] SI-03.17 — Endpoint POST /videos/:slug/reprocess
- [ ] SI-03.18 — Endpoint GET /videos/:slug/playback (URL de streaming)
- [ ] SI-03.19 — Endpoint GET /videos/:slug/download (URL de download)
- [ ] SI-03.20 — Regenerar openapi.json com os endpoints de vídeo
- [ ] SI-03.21 — Criar topologia do worker: entrypoint, WorkerModule e container
- [ ] SI-03.22 — Implementar ffprobe/ffmpeg do worker (probe, aceitação, thumbnail e playback)
- [ ] SI-03.23 — Implementar VideoProcessor (consumo do job, saídas e transições finais)
- [ ] SI-03.24 — E2E do pipeline completo (upload → processamento → streaming e download)
- [ ] Pendências PB-1 a PB-8 e PB-10 a PB-14 resolvidas (via `/decide`) antes ou durante o `/implement` dos SIs que as citam; PB-9 registrada como tarefa separada

**Full test suites:**

- [ ] Backend tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
