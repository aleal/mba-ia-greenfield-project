# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 9/26 completed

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
- **Status:** completed
- **Tests:** no tests (Infra — ACs verificados manualmente: `minio` healthy e `storage-init` Exited (0); bucket `streamtube-videos` listado via `mc ls`; segundo `docker compose up storage-init` → "already exists", exit 0; `MINIO_API_STALE_UPLOADS_EXPIRY=48h` no env do `minio`; `minio --version` → `RELEASE.2026-11-23T00-10-37Z`; imagens fixadas por digest / tag 2.43.1, sem `latest`)
- **Observations:**
  - Bloqueio anterior (imagem oficial do MinIO indisponível) resolvido por `minio-local-image-chainguard/TD-01`: `cgr.dev/chainguard/minio@sha256:3d31f083…070a` (entrypoint `/usr/bin/minio`, sem Cmd, user 65532), com `command: ["server", "/data"]` explícito.
  - Credenciais do MinIO e do `storage-init` vêm do `.env` por interpolação do Compose (`${S3_ACCESS_KEY_ID}`, `${S3_SECRET_ACCESS_KEY}`, `${S3_REGION}`, `${S3_BUCKET}`) — fonte única com a config da API.
  - `storage-init` roda via `/bin/sh -c` capturando a saída do `create-bucket` e tratando `BucketAlreadyOwnedByYou` como sucesso; qualquer outro erro propaga o código de saída.

### SI-03.4 — Suporte de teste: fixtures de vídeo e helpers de storage e fila
- **Status:** completed
- **Tests:** no tests (suporte de teste — ACs verificados manualmente: 7 fixtures somando 216 KB; ffprobe `h264-aac.mp4` = H.264 320×180 + AAC, 2.000 s, `moov` depois do `mdat` (sem faststart); `vp9-opus.webm` = VP9 + Opus; `cover-art-only.m4a` = único stream de vídeo com `attached_pic=1`; `truncated.mp4` → ffprobe rc=1 "moov atom not found"; segunda execução do script rc=0 com fixtures byte-idênticas; URL pré-assinada de `PutObject` assinada para `localhost:9000` e enviada ao `minio:9000` com o `Host` original → 200 + ETag, `HeadObject` confirma 5 bytes; `obliterate` zera a fila com prefix de teste)
- **Observations:**
  - **Dependência adicionada fora do SI-03.1:** `ioredis ^5.11.1`. O `bullmq@6` tornou o `ioredis` peer **opcional** ("Redis users must install ioredis explicitly", changelog v6) — sem ele, `new Queue(..., { connection })` falha em runtime. A faixa `^5` é a única que satisfaz `bullmq` (`>=5.0.0`) e o peer opcional do `typeorm@0.3.28` (`^5.0.4`); `ioredis@6` gera ERESOLVE. Lacuna da lista de dependências do SI-03.1 — vale ajustar o plano/library-refs.
  - Fixtures geradas dentro do container (ffmpeg 5.1 da imagem) com `-map_metadata -1 -fflags +bitexact`, tornando a regeneração determinística. `truncated.mp4` = primeiros 16 KiB do `h264-aac.mp4`; `not-video.pdf` é um PDF mínimo escrito pelo script.
  - Bucket de teste = `${S3_BUCKET}-test` (`streamtube-videos-test`), criado por `ensureTestBucket` (idempotente) — os testes nunca usam o bucket da aplicação. `clearTestBucket(client, prefix?)` apaga os objetos **e** aborta os multipart uploads pendentes.
  - `sendPresignedRequest` usa `node:http` (não `fetch`) porque o `fetch`/undici não permite sobrescrever o header `Host`.
  - `TEST_QUEUE_PREFIX = test-{pid}-{timestamp}`, único por execução do Jest.

### SI-03.5 — Criar entidade Video e migration da tabela videos
- **Status:** completed
- **Tests:** 14/14 passing (video.entity.integration-spec.ts — 10; migrations.integration-spec.ts — 4), verde em 3 execuções seguidas
- **Observations:**
  - Migration gerada pela CLI: `1796172359197-CreateVideos.ts` (enum `videos_processing_status_enum`, unique de `slug`, FK `channel_id` → `channels.id` `ON DELETE NO ACTION`, `down` simétrico).
  - Colunas `bigint` (`declared_size_bytes`, `size_bytes`, `bit_rate`) e `decimal(10,3)` (`duration_seconds`) usam `numericTransformer` (`src/common/database/numeric.transformer.ts`) para expor `number` em vez da string do driver `pg` — valores bem abaixo de `Number.MAX_SAFE_INTEGER` (10 GiB).
  - Relação `Video → Channel` **unidirecional** (`@ManyToOne(() => Channel)`, como no plano). Desvio consciente da regra `nestjs-entities.md` ("both sides"): um `Channel.videos` inverso obrigaria as 10 suítes com `ALL_ENTITIES` próprio a carregar `Video`. Se o inverso for desejado, extrair um `ALL_ENTITIES` compartilhado em `src/test/` é uma tarefa separada.
  - `cleanAllTables` apaga `videos` antes de `channels`, mas só se a tabela existir (`to_regclass`), porque suítes que não carregam `Video` podem rodar com um schema sincronizado sem ela.
  - **Correção de flakiness em `migrations.integration-spec.ts`:** o `beforeAll` fazia `DROP TABLE ... CASCADE` em paralelo (`Promise.all`); com a FK `videos → channels` isso passou a gerar `deadlock detected` (~4 de 6 execuções), deixando o banco compartilhado meio derrubado. Trocado por um único `DROP TABLE IF EXISTS a, b, ... CASCADE`.

### SI-03.6 — Declarar exceções de domínio do catálogo de vídeo
- **Status:** completed
- **Tests:** 18/18 passing (domain-exception.filter.spec.ts — 6 existentes + 10 de mapeamento status/`error` + 2 de mensagem genérica para `StorageUnavailableException` / `QueueUnavailableException`)
- **Observations:**
  - Exceções em `src/videos/exceptions/video.exceptions.ts`, uma por código do Error Catalog, todas estendendo `DomainException`; mensagens sem host, bucket, chave ou erro do SDK.

### SI-03.7 — Criar StorageModule com clientes interno/público e operações multipart
- **Status:** completed
- **Tests:** 25/25 passing (storage.errors.spec.ts — 13 unit; storage.service.integration-spec.ts — 12 contra o MinIO real, bucket de teste; suíte de integração ≈1,7 s)
- **Observations:**
  - **Falha de infraestrutura simulada pela infraestrutura, não por mocks** (instrução do usuário): no cenário "endpoint interno inalcançável", o módulo de teste sobrescreve o provider `STORAGE_S3_CLIENT.INTERNAL` por um `S3Client` real apontando para `http://unreachable-host:9`; as operações falham com erro de rede real (DNS), mapeado para `StorageUnavailableError` com o erro original em `cause`. Padrão a reutilizar nos SIs seguintes (storage fora, `DeleteObject` falhando).
  - Clientes S3 expostos por tokens (`STORAGE_S3_CLIENT.INTERNAL` / `.PUBLIC` em `storage.constants.ts`) para permitir esse override; `StorageModule` destrói os dois clientes em `onApplicationShutdown`.
  - Testes sobrescrevem `storageConfig.KEY` com `bucket = TEST_BUCKET`; o bucket da aplicação nunca é tocado.
  - `listParts` aceita `pageSize` opcional (padrão `LIST_PARTS_PAGE_SIZE = 1000`) para o teste de paginação exercitar várias páginas com 5 partes em vez de enviar mais de 1000.
  - `mapS3Error` casa pelo `name` do erro do SDK (padrão da doc do SDK v3) usando `Object.hasOwn`, para nomes como `constructor` não casarem com propriedades herdadas.

### SI-03.8 — Estender o storage com operações de objeto, upload de saídas e URLs pré-assinadas
- **Status:** completed
- **Tests:** 29/29 passing (storage.service.integration-spec.ts — 22: 8 de multipart do SI-03.7 + 6 de objeto/`uploadFile` + 8 de endpoint inalcançável; storage-presigner.service.integration-spec.ts — 7), MinIO real, ≈5 s
- **Observations:**
  - `uploadFile` testado com arquivo de 67 MiB (> `partSize` 64 MiB → multipart de 2 partes) e com o thumbnail `image/jpeg` (PutObject único); `OUTPUT_UPLOAD = { PART_SIZE_BYTES: 64 MiB, QUEUE_SIZE: 4 }` em `storage.constants.ts`.
  - Presigner assina com um `signingDate` único por chamada (opção `signingDate` de `RequestPresigningArguments`, conferida nos tipos instalados) e devolve `expiresAt = signingDate + TTL`, o que torna o `expiresAt` exato e igual ao `X-Amz-Expires` da URL.
  - `presignInternalRead` fica no `StoragePresignerService` (cliente **interno**, TTL de `workerConfig`); verificado com `fetch` direto em `minio:9000` de dentro do container, sem ajuste de `Host`. URLs de parte/entrega verificadas com host `localhost:9000` (`S3_PUBLIC_ENDPOINT`) via `sendPresignedRequest`.
  - Cenário "storage inalcançável" estendido a `headObject`, `readRange`, `deleteObject` e `uploadFile` com o mesmo override de `STORAGE_S3_CLIENT.INTERNAL` → `http://unreachable-host:9` (erro de rede real, sem mock).
  - O builder do módulo de teste virou helper compartilhado: `createStorageTestingModule(internalClient?)` + `UNREACHABLE_S3_ENDPOINT` em `src/test/storage.ts` (carrega `storageConfig` + `workerConfig`, sobrescreve o bucket com `TEST_BUCKET`).

### SI-03.9 — Criar QueueModule com a fila video-processing e o produtor do job
- **Status:** completed
- **Tests:** 7/7 passing (video-processing.producer.spec.ts — 3 unit; queue.module.spec.ts — 1 compilação; video-processing.producer.integration-spec.ts — 3 contra o Redis real), ≈2,7 s
- **Observations:**
  - **Jest × ESM:** `@nestjs/bullmq@12` e `@nestjs/bull-shared@12` são `"type": "module"` sem build CJS. Em runtime o Node 25 carrega via `require(esm)`, mas o loader CJS do Jest falha com `SyntaxError: Unexpected token 'export'`. Correção sem trocar a versão decidida no SI-03.1: `transformIgnorePatterns` com exceção para esses dois pacotes + transform `ts-jest` dedicado (`allowJs`, `module: commonjs`, `moduleResolution: node10`, `isolatedModules`) em `package.json` (jest) **e** `test/jest-e2e.json`. Nenhum `import.meta`/top-level await nesses pacotes.
  - **Falha de Redis simulada pela infraestrutura** (instrução do usuário): o cenário "Redis fora" sobrescreve o provider `queueConfig.KEY` com `connection: { host: 'unreachable-host', port: 9 }`, usando o `QueueModule` real (inclusive o `enableOfflineQueue: false` da fila do produtor). `enqueue` rejeita com `EnqueueFailedError` dentro de `QUEUE_ENQUEUE_TIMEOUT_MS` (1000 ms no teste). Sem mock de código da aplicação.
  - Caminho feliz: o provider `getQueueToken('video-processing')` é sobrescrito por uma `Queue` real com o mesmo nome e conexão fail-fast, sob `TEST_QUEUE_PREFIX`, porque o `QueueModule` não expõe `prefix` configurável (adicionar `QUEUE_PREFIX` ao config seria mudança fora do plano). `obliterate({ force: true })` no `beforeEach`.
  - `registerQueueAsync` recebe a conexão **completa** do produtor (`{ ...connection, enableOfflineQueue: false }`) porque o `@nestjs/bullmq` faz merge raso das opções da fila sobre as do `forRootAsync`. O `forRootAsync` fica com a conexão padrão, para o worker (SI-03.22).
  - O produtor registra um listener de `error` na fila (log `warn`). Sem ele, o BullMQ só imprime os erros de conexão no console.
  - **Ruído conhecido:** o bloco "Redis fora" deixa o Jest ~2 s além do fim ("Jest did not exit one second after…"), e o processo encerra sozinho. `--detectOpenHandles` não aponta nenhum handle, e `retryStrategy: () => null` não muda nada, então não é o timer de reconexão do ioredis. `queue.disconnect()` no `afterAll` trava (espera uma conexão que nunca fica pronta). Vale investigar como tarefa separada.
  - **Infra do host:** comandos `docker compose exec` tiveram travamentos intermitentes nesta sessão (lint de 4 arquivos > 5 min, uma execução da suíte de storage reportada com 947 s, que roda em ~1,7 s). Não foram reproduzíveis e não vêm do código.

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
