# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 21/26 completed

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
- **Status:** completed
- **Tests:** 28/28 passing (channels.service.integration-spec.ts — 7, 2 novos de `findByUserId`; video-state.service.integration-spec.ts — 21 contra o Postgres real, inclusive corrida de duas chamadas concorrentes em `startProcessingFromDraft` e `startReprocessing`)
- **Observations:**
  - Context7 indisponível nesta sessão (timeout de ~16 min e depois `ECONNRESET`); a API do TypeORM 0.3.28 foi conferida nas tipagens instaladas (`UpdateQueryBuilder.set` aceita `() => string`, `returning(string[])`, `UpdateResult.raw`/`affected`).
  - Transições implementadas com `createQueryBuilder().update(Video)…where(estado de origem)`; as que devolvem a tentativa usam `RETURNING processing_attempt` (linhas em `UpdateResult.raw` no Postgres), as demais devolvem `affected === 1`.
  - `createDraft` usa `insert` (não `save`, que faria um SELECT pelo id) e traduz a unique violation em `slug` para `VideoSlugConflictError` (`src/videos/video-state.errors.ts`), consumido pelo retry do initiate (SI-03.12). Helper `isPgUniqueViolationOnColumn` criado em `src/common/database/pg-errors.ts`; o `ChannelsService` ainda tem uma cópia privada equivalente — trocar pelo helper compartilhado é tarefa separada (fora do escopo).
  - Tipos de entrada exportados pelo serviço: `CreateDraftInput`, `VideoReadyMetadata`, `VideoOutputKeys`, `DraftRejectionCode`, `ProcessingFailureCode` (os dois últimos restringem os códigos por transição).
  - Testes rodados diretamente no container com saída filtrada, em vez de um subagente, para economizar contexto.

### SI-03.11 — Criar gerador de slug e detector de assinatura de container
- **Status:** completed
- **Tests:** 18/18 passing (video-slug.util.spec.ts — 2; container-signature.util.spec.ts — 16: fixtures `h264-aac.mp4`/`audio-only.m4a` → ISO-BMFF, `vp9-opus.webm` → Matroska/WebM, `not-video.pdf`/`image.jpg` → `null`, mais buffers sintéticos por regra)
- **Observations:**
  - `generateVideoSlug` = `randomBytes(8).toString('base64url')` (8 bytes → exatamente 11 caracteres, sem padding).
  - `detectContainer` devolve um `VideoContainer` (`matroska-webm` | `iso-bmff` | `quicktime-legacy`) ou `null`; `CONTAINER_SIGNATURE_HEAD_BYTES = 4096` exportado para a leitura de faixa do complete (SI-03.16).

### SI-03.12 — Endpoint POST /videos (initiate)
- **Status:** completed
- **Tests:** 25/25 passing (videos.service.spec.ts — 9 unit; dto/video-response.dto.spec.ts — 6 unit; videos.module.spec.ts — 1 compilação; videos.service.integration-spec.ts — 2 contra Postgres + MinIO reais; test/videos-initiate.e2e-spec.ts — 7 E2E, cenários 1.1–1.7 do spec `videos-initiate.plan.md`)
- **Observations:**
  - **Storage fora simulado pela infraestrutura** (instrução do usuário): no E2E e no teste de integração, o provider `STORAGE_S3_CLIENT.INTERNAL` é sobrescrito por um `S3Client` real em `UNREACHABLE_S3_ENDPOINT` (`http://unreachable-host:9`) → `getaddrinfo ENOTFOUND` real → `StorageUnavailableError` → `503 STORAGE_UNAVAILABLE`, sem linha criada. Nenhum código da aplicação mockado.
  - Helper compartilhado dos E2E de vídeo: `test/videos-e2e.helpers.ts` — `createVideosE2eApp({ internalS3Client? })` (AppModule + config global do `main.ts`, bucket `TEST_BUCKET`, fila `video-processing` sobrescrita por uma `Queue` real sob `TEST_QUEUE_PREFIX`), `createAuthenticatedUser` (usuário + canal via `UsersService.createUserWithChannel`, access token assinado pelo `JwtService` da aplicação, verificado pelo guard global real) e `openMultipartUploads`.
  - Throttle: `@Throttle({ default: { limit: 120, ttl: 60_000 } })` na classe (`src/videos/videos.throttle.ts`), sobrescrevendo o throttler `default` global (10/60 s). No `@nestjs/throttler` 6.5 o contador é por handler; o E2E 1.7 usa corpos inválidos (o guard conta antes do `ValidationPipe`) para não abrir 120 sessões multipart.
  - `VideosService.initiate`: canal via `findByUserId` (usuário sem canal → `Error` interno/500, invariante de phase-02), `id` por `randomUUID()` antes do insert, `CreateMultipartUpload` antes do insert, colisão de slug → `VideoSlugConflictError` → novo slug com o mesmo `id`, até `MAX_SLUG_ATTEMPTS = 5`. Detalhe do erro de storage só no log (`Logger.error` com o id do vídeo e a chave).
  - Constantes/regras em `src/videos/videos.constants.ts` (`UPLOAD_PART_SIZE_BYTES`, `MAX_VIDEO_SIZE_BYTES`, allowlists, `originalKeyFor`, `totalPartsFor`); resposta do `201` em `InitiateVideoResponse` / `UploadSessionResponse` (`dto/initiate-video-response.dto.ts`).
  - O `VideosModule` importa `QueueModule` desde já (conforme o plano), embora o initiate não enfileire — o `AppModule` passa a abrir conexão com o Redis.

### SI-03.13 — Endpoint GET /videos/:slug (status do dono)
- **Status:** completed
- **Tests:** 8/8 passing (videos.service.spec.ts — 4 novos de `getOwned`: vídeo ausente, vídeo de outro canal, usuário sem canal → `VideoNotFoundException`, busca escopada pelo canal; test/videos-status.e2e-spec.ts — 4 E2E, cenários 1.1–1.4 do spec `videos-status.plan.md`). Regressão: videos.service.spec.ts 13/13 e videos-initiate.e2e-spec.ts 7/7.
- **Observations:**
  - `VideosService.getStatus(userId, slug)` faz o `toVideoResponse(getOwned(...))`, para o controller não conter transformação (regra de layer separation); `getOwned` fica público para as próximas rotas `/videos/:slug`.
  - Usuário autenticado sem canal → `404 VIDEO_NOT_FOUND` no `getOwned` (no initiate continua sendo erro interno, porque lá o canal é obrigatório para criar).
  - Helpers E2E ampliados: `VALID_INITIATE_BODY` e `initiateVideo(app, user, body?)` em `test/videos-e2e.helpers.ts`. Estados `ready`/`failed` dos cenários 1.2/1.3 são montados com update direto na linha criada pelo initiate.

### SI-03.14 — Endpoint GET /videos/:slug/upload/parts
- **Status:** completed
- **Tests:** 25/25 passing (videos.service.spec.ts — 11 novos: 4 ramos da regra IC-6 em `resolveMissingUpload` + 7 de `listUploadedParts`, inclusive mapeamento `StorageUnavailableError` → `StorageUnavailableException`; videos.service.integration-spec.ts — 3 novos contra MinIO real: partes enviadas, upload abortado → `UploadExpiredException` com o vídeo em `draft`, upload já concluído → `VideoNotInUploadException`; test/videos-upload-parts.e2e-spec.ts — 7 E2E, cenários 1.1–1.5 do spec `videos-upload-parts.plan.md`; mais 4 já existentes de `getOwned` reexecutados)
- **Observations:**
  - **Storage fora simulado pela infraestrutura** no cenário 1.5: o rascunho é criado na app saudável e a listagem roda numa segunda app com `STORAGE_S3_CLIENT.INTERNAL` → `http://unreachable-host:9` (erro de DNS real) → `503 STORAGE_UNAVAILABLE`; o vídeo continua `draft`.
  - Cenário 1.1 do spec pede as URLs via `POST /videos/:slug/upload/part-urls`, rota do SI-03.15. Neste SI as partes são pré-assinadas pelo `StoragePresignerService` da app (mesmo presigner público que a rota usa) e enviadas por `sendPresignedRequest`; o teste passa a usar a rota no SI-03.15.
  - `resolveMissingUpload` devolve o `ObjectHead` do original quando ele está presente ("consumido por complete concorrente"), para o complete retomado (SI-03.16) seguir do tamanho em diante; listagem e URLs de partes convertem esse resultado em `VideoNotInUploadException`. Vídeo relido inexistente → `VideoNotFoundException`.
  - Tratamento de erro de storage centralizado em `rethrowStorageFailure` (log com id do vídeo + chave + erro original; `StorageUnavailableError` → `StorageUnavailableException`; demais erros propagam); `withStorage` do initiate passou a usá-lo.

### SI-03.15 — Endpoint POST /videos/:slug/upload/part-urls
- **Status:** completed
- **Tests:** 13/13 passing (videos.service.spec.ts — 7 novos de `getPartUrls`: limite de `totalParts`, ordem das checagens posse → `draft` → limite → storage, `NoSuchUpload` delegado à regra IC-6 (ausente → 410, consumido → 409, sem assinar), falha de rede → 503; videos.service.integration-spec.ts — 1 novo contra MinIO real: URL com origem `S3_PUBLIC_ENDPOINT` aceita o `PUT` pelo helper de `Host` preservado e a parte aparece na listagem; test/videos-upload-part-urls.e2e-spec.ts — 5 E2E, cenários 1.1–1.5 do spec `videos-upload-part-urls.plan.md`). Rodada de regressão ao fim do lote: `src/videos` + `src/channels` + `openapi-export.integration-spec.ts` 131/131; E2E `videos-*` + `swagger.e2e-spec.ts` 29/29.
- **Observations:**
  - **Conflito plano × regra, seguido o plano:** o número de parte acima de `totalParts` lança `BadRequestException` do service (ação técnica 2 do SI), contrariando `nestjs-services.md` ("never throw NestJS HTTP exceptions from services"). Mantido porque o plano exige o `400 VALIDATION_ERROR` do filtro existente; a alternativa seria uma exceção de domínio `VALIDATION_ERROR` — vale decidir num ajuste de plano.
  - `test/videos-upload-parts.e2e-spec.ts` (cenário 1.1 do SI-03.14) passou a obter as URLs pela rota `POST /videos/:slug/upload/part-urls`, como pede o spec; no SI-03.14 ele usava o `StoragePresignerService` direto porque a rota ainda não existia.
  - `VideosService` passou a injetar `StoragePresignerService` (exportado pelo `StorageModule`, sem mudança de módulo). A assinatura usa `withStorage`, então uma falha de assinatura mapeada para `StorageUnavailableError` também vira `503`.
  - `MAX_PART_URLS_PER_REQUEST = 100` em `videos.constants.ts`; DTO com `@ArrayMinSize(1)`, `@ArrayMaxSize(100)`, `@ArrayUnique()`, `@IsInt/@Min(1, { each: true })`.
  - **Correção pós-lote (regra `nestjs-services` / `nestjs-layer-separation`):** o `BadRequestException` do service foi trocado por `PartNumberOutOfRangeException` (`src/videos/exceptions/video.exceptions.ts`), subclasse de `DomainException` com `errorCode = 'VALIDATION_ERROR'` e `400`, convertida pelo `DomainExceptionFilter`. Para manter o envelope idêntico ao do `ValidationPipe` (`message: string[]`), `DomainException` ganhou o getter `responseMessage` (padrão = `message`), que o filtro passou a usar; a nova exceção o sobrescreve com `[message]`. Testes: `domain-exception.filter.spec.ts` (+1, envelope com lista), `videos.service.spec.ts` (caso do limite agora espera `PartNumberOutOfRangeException`), `test/videos-upload-part-urls.e2e-spec.ts` 1.3 passa a conferir também que `message` é lista — 50/50 unit + 5/5 E2E, `tsc --noEmit` 0.
  - Final do lote SI-03.10–SI-03.15: suíte completa, `npm run lint` global e `openapi.json` (SI-03.21) ainda não rodados/regenerados — ficam para os próximos lotes / verificação final.

### SI-03.16 — Implementar a fase de storage do complete (multipart, retomada, tamanho e assinatura)
- **Status:** completed
- **Tests:** 57/57 passing (videos.service.spec.ts — 45, sendo 14 novos de `runCompleteStoragePhase`: aceite, `INVALID_SIZE` por divergência e por > 10 GiB, `INVALID_CONTENT`, `InvalidMultipartPartsError` → 400, retomada com reaproveitamento do `HeadObject` da regra IC-6, `NoSuchUpload` → 410/409, objeto sumido no `HeadObject`/leitura da assinatura → 409/410 conforme o estado relido, falha de rede em cada passo → 503; videos.service.integration-spec.ts — 12, sendo 6 novos contra MinIO + Postgres reais com as fixtures `h264-aac.mp4` e `not-video.pdf`). `tsc --noEmit` 0, ESLint dos arquivos tocados limpo.
- **Observations:**
  - Context7 voltou nesta sessão: consultados `/taskforcesh/bullmq` e `/aws/aws-sdk-js-v3` (sem índice para as versões exatas `6.7.10` / `3.1183.0` — o Context7 serviu a doc atual; o casamento de erros do SDK por `name`, já usado em `mapS3Error`, segue o padrão documentado).
  - Veredito tipado como `CompleteStorageVerdict` (`accepted` | `rejected` com `DraftRejectionCode`), exportado de `videos.service.ts`; a fase nunca escreve na linha do vídeo.
  - No caminho retomado, o `ObjectHead` devolvido por `resolveMissingUpload` é reaproveitado no passo 3 (sem um segundo `HeadObject`).
  - Passos 3 e 4 passam por `readOriginal`: `StorageObjectNotFoundError` → releitura do vídeo (fora de `draft` → 409, em `draft` → 410); qualquer outro erro cai no `rethrowStorageFailure`, e como `mapS3Error` converte tudo que não reconhece em `StorageUnavailableError`, vira `503` — inclusive `EntityTooSmall` do `CompleteMultipartUpload` (parte < 5 MiB fora da última), que o Error Catalog não prevê. Vale avaliar num ajuste de plano se deveria ser `INVALID_UPLOAD_PARTS`.
  - **Storage fora simulado pela infraestrutura:** o rascunho é criado na app saudável e a fase roda no módulo com `STORAGE_S3_CLIENT.INTERNAL` → `http://unreachable-host:9` (falha de DNS real no `CompleteMultipartUpload`); a linha é comparada antes/depois. A falha nos passos 3/4 com a rede fora não é alcançável de forma real sem um storage que responda ao passo 1 e caia no seguinte, então esses ramos ficam cobertos pelos testes unitários.
  - As fixtures cabem numa única parte (< 5 MiB), então o multipart de integração usa uma parte só.

### SI-03.17 — Endpoint POST /videos/:slug/upload/complete
- **Status:** completed
- **Tests:** 30/30 passing (videos.service.spec.ts — 8 novos de `complete`: aceite com `enqueue(id, n)` e resposta relida, `draft` checado antes do storage, perdedor do update → 409 sem enqueue, falha de enqueue → compensação + 503 sem delete, rejeição com update **antes** do delete, `INVALID_SIZE` com o tamanho real, delete falhando mantém o 422, perdedor do update de rejeição → 409 sem delete; videos.service.integration-spec.ts — 2 novos contra Postgres + MinIO + Redis reais: job `{videoId}-1` com `{ videoId, attempt: 1 }`, dois completes concorrentes → um vence, `VideoNotInUploadException` no outro, um único job; test/videos-upload-complete.e2e-spec.ts — 8 E2E, cenários 1.1–1.8 do spec `videos-upload-complete.plan.md`). Integração e E2E do complete verdes em 3 execuções seguidas; regressão `test/videos-*` 31/31, `videos.module.spec.ts` + `src/queue` 8/8. `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - Context7: `/typestack/class-validator` (sem índice para `0.14.4`; servido `0.14.0`) para `@ValidateNested({ each: true })` + `@Type`; `/aws/aws-sdk-js-v3` para `middlewareStack.add` (doc atual).
  - **`DeleteObject` falhando simulado pela infraestrutura** (instrução do usuário): `createTestS3ClientUnreachableFor('DeleteObjectCommand')` em `src/test/storage.ts` — um `S3Client` real com um middleware no passo `build` que manda **só** esse comando para `unreachable-host:9`; os demais comandos chegam ao MinIO. O E2E 1.4 sobe uma segunda app com esse cliente no `STORAGE_S3_CLIENT.INTERNAL` e confirma que o original ficou órfão (o delete falhou de verdade, com erro de DNS real). Nenhum código da aplicação mockado.
  - **Redis fora simulado pela infraestrutura:** opção `redisUnreachable` de `createVideosE2eApp` sobrescreve `queueConfig.KEY` com `UNREACHABLE_REDIS` (`src/test/queue.ts`), e o `QueueModule` real constrói a fila do produtor contra o endereço inalcançável. Mesmo com `enableOfflineQueue: false`, o `add` só falha pelo limite `QUEUE_ENQUEUE_TIMEOUT_MS` (~5,1 s no E2E 1.7), dentro do AC.
  - A suíte de integração do `VideosService` passou a importar `QueueModule` + `queueConfig`, com o token da fila sobrescrito por uma `Queue` real sob `TEST_QUEUE_PREFIX`. O `@nestjs/bullmq` só fecha no shutdown as filas que ele mesmo cria, então a fila de teste compartilhada sobrevive ao `close()` do módulo de "storage fora".
  - **Delete best-effort × regra `nestjs-services` ("catch termina em throw"):** `rejectUpload` monta a exceção de rejeição antes do `DeleteObject`, e o `catch` registra a falha no log (id do vídeo + chave) e **lança** a rejeição. A falha do delete não é engolida: a requisição sempre termina na exceção de domínio do 422, como o plano exige.
  - `enqueueProcessing` (enqueue + compensação + `QueueUnavailableException`) e `currentResponse` (releitura → `toVideoResponse`) ficam privados no `VideosService` para o reprocess (SI-03.18) reutilizar.
  - `MAX_UPLOAD_PART_NUMBER = 10000` em `videos.constants.ts`. `parts[]` sem limite superior de itens, como no contrato; o tamanho do corpo fica limitado pelo body-parser padrão (100 kB).

### SI-03.18 — Endpoint POST /videos/:slug/reprocess
- **Status:** completed
- **Tests:** 16/16 novos passing (videos.service.spec.ts — 4 de `reprocess`: enqueue da tentativa incrementada + resposta relida, inelegível → `VideoNotReprocessableException` sem enqueue, falha de enqueue → compensação + 503, posse antes da transição; videos.service.integration-spec.ts — 1 contra Postgres + Redis reais: `failed` + `PROCESSING_ERROR` com `processing_attempt = 2` → `processing`, contador 3, job `{videoId}-3` com `{ videoId, attempt: 3 }`; test/videos-reprocess.e2e-spec.ts — 11 E2E, cenários 1.1–1.5 do spec `videos-reprocess.plan.md`, com o 1.2 parametrizado nos 7 estados inelegíveis). Rodada conjunta: unit + integração de `VideosService` 72/72. `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - **Divergência no spec `videos-reprocess.plan.md`, cenário 1.4 (e no AC #4 do plano):** o spec espera o job `{videoId}-{n + 1}` no reprocess feito depois do `503`, com `n` = tentativa inicial. Mas a ação técnica 1 manda **não** reverter `processing_attempt` na compensação, então o reprocess que falhou já consome `n + 1` e o seguinte enfileira `n + 2`. Segui a ação técnica (e o TD-12, revisão AMB-14: um `jobId` novo por tentativa). O E2E confere `processing_attempt = n + 1` depois do `503` e o job `{videoId}-{n + 2}` depois da nova chamada. Vale corrigir o texto do spec/AC (`n` = contador depois da falha) num ajuste de plano.
  - **Redis fora simulado pela infraestrutura** com o mesmo `createVideosE2eApp({ redisUnreachable: true })` do SI-03.17. O "Redis de volta" é a app saudável, sobre o mesmo banco, reprocessando o mesmo vídeo com o token do mesmo usuário (mesmo `JWT_SECRET`).
  - `reprocess` reutiliza `enqueueProcessing` e `currentResponse` do SI-03.17; o service não lê o estado antes do update condicional — a elegibilidade fica toda no `WHERE` de `startReprocessing`, o que também cobre o perdedor concorrente.
  - Os estados inelegíveis do E2E 1.2 são montados com update direto na linha criada pelo initiate (o worker está fora desta suíte), como nos SIs 03.13/03.14.

### SI-03.19 — Endpoint GET /videos/:slug/playback (URL de streaming)
- **Status:** completed
- **Tests:** 11/11 novos passing (videos.service.spec.ts — 5 de `getPlaybackUrl`: assina `playback_key` sem `downloadFilename`, `draft`/`processing`/`failed` → `VideoNotReadyException` sem assinar, vídeo fora do canal → `VideoNotFoundException`; suíte 62/62; test/videos-playback.e2e-spec.ts — 6 E2E, cenários 1.1–1.4 do spec `videos-playback.plan.md`, com o 1.3 parametrizado nos 3 estados). `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - DTO de resposta `DeliveryUrlResponse` (`dto/delivery-url-response.dto.ts`, `{ url, expiresAt }`), reaproveitado pelo download (SI-03.20). A regra "403 por expiração → pedir nova URL" está na descrição da operação e do campo `url`.
  - A opção do presigner instalado chama-se `downloadFilename` (o plano escreve `downloadFileName` no SI-03.20); vale a do código do SI-03.8.
  - `getOwnedReady` (posse → `ready`, senão `VideoNotReadyException`) fica privado no service para o download reutilizar.
  - Helper E2E `createReadyVideo(ctx, user, s3)` em `test/videos-e2e.helpers.ts`: cria o rascunho pelo `POST /videos`, grava `h264-aac.mp4` como `videos/{id}/playback.mp4` (`ContentType: video/mp4`) no bucket de teste e move a linha para `ready` com update direto, já que o worker não faz parte das suítes da API. Também foi criado `videoFixture(name)`.
  - E2E 1.1 confere `expiresAt` entre o início da requisição + TTL (com 1 s de folga, porque o `X-Amz-Date` tem precisão de segundo) e o fim + TTL. O 1.2 usa `sendPresignedRequest` (Host preservado) com `Range: bytes=0-1023`: `206`, `video/mp4` e 1024 bytes.

### SI-03.20 — Endpoint GET /videos/:slug/download (URL de download)
- **Status:** completed
- **Tests:** 10/10 novos passing (videos.service.spec.ts — 4 de `getDownloadUrl`: assina `playback_key` com `downloadFilename = {slug}.mp4`, `draft`/`processing`/`failed` → `VideoNotReadyException` sem assinar; suíte 66/66; test/videos-download.e2e-spec.ts — 6 E2E, cenários 1.1–1.4 do spec `videos-download.plan.md`, com o 1.3 parametrizado nos 3 estados). `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - Reutiliza `getOwnedReady` e o `DeliveryUrlResponse` do SI-03.19; a opção passada ao presigner é `downloadFilename` (nome no código do SI-03.8).
  - E2E 1.2: `GET` na URL pelo `sendPresignedRequest` devolve `200`, `Content-Disposition: attachment; filename="{slug}.mp4"` e um corpo byte a byte igual a `h264-aac.mp4` (o objeto gravado como `playback.mp4` por `createReadyVideo`).
  - O slug (`base64url`, 11 caracteres de `[A-Za-z0-9_-]`) não precisa de escape dentro do `filename="…"`.

### SI-03.21 — Regenerar openapi.json com os endpoints de vídeo
- **Status:** completed
- **Tests:** 13/13 passing (openapi-export.integration-spec.ts — 9 existentes + 4 novos em `/videos routes`: as oito operações presentes, `summary` não vazio, esquema Bearer `access-token` em todas, `ApiErrorEnvelope` em toda resposta ≥ 400). ACs conferidos no `openapi.json` exportado: oito operações com os status de `### API Contracts`; `CreateVideoDto.sizeBytes` com `minimum: 1` / `maximum: 10737418240` e `title` com `maxLength: 100`; segundo `npm run openapi:export` byte a byte idêntico (`cmp`). Regressão do lote: `src/videos` + `src/common` + `src/queue` + `src/storage` + `src/channels` + openapi 249/249; E2E `test/videos-*` + `swagger` 60/60. `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - **Bug anterior corrigido (export sem schemas de DTO):** o `openapi:export` rodava via `ts-node`, que não aplica o plugin do `@nestjs/swagger`. Por isso o `openapi.json` commitado tinha, por exemplo, `RegisterDto` com `properties: {}`, e o AC de `sizeBytes`/`title` não seria atendido. O script passou a ser `nest build && node dist/openapi-export.js`: exporta a partir do build, onde o transformer AST do plugin (configurado em `nest-cli.json`) já aplicou as regras de `class-validator` e o JSDoc — o mesmo caminho da Swagger UI em runtime. Efeito colateral esperado: o diff do `openapi.json` também preenche os schemas dos DTOs de auth.
  - **Ação técnica 2 (conferir `src/metadata.ts` regenerado) não se aplica a este setup:** o projeto compila com `tsc` + transformer AST, e o próprio stub de `src/metadata.ts` registra que nesse caminho nenhum arquivo é gerado (só no SWC). Tentei gerar o arquivo com o `PluginMetadataGenerator` do `@nestjs/cli`, mas o mapa de imports gerado usa `import("./…")` sem extensão, o que não resolve sob `module: nodenext` (a opção `esmCompatible` só corrige as referências de tipo, não o mapa). Revertido: `src/metadata.ts` continua o stub, sem mudança. Vale ajustar o texto do plano/TD-01 para "schemas vindos do plugin via build".
  - **Limites vindos de constantes não são lidos pelo plugin:** o shim de `class-validator` só avalia argumentos literais, então `@Max(MAX_VIDEO_SIZE_BYTES)`, `@Length(1, VIDEO_TITLE_MAX_LENGTH)`, `@Max(MAX_UPLOAD_PART_NUMBER)` e `@ArrayMaxSize(MAX_PART_URLS_PER_REQUEST)` sumiam do schema (inclusive na UI de runtime). Conforme a regra `nestjs-dtos` ("`@ApiProperty` quando o plugin não consegue inferir"), adicionei `@ApiProperty` **só com o limite ausente**, alimentado pela mesma constante do validator (sem risco de divergência). O `@ApiProperty` se mescla com o plugin: descrição e `minimum`/`minLength` continuam vindo do plugin.
  - O teste de integração roda `exportSpec` via `ts-jest` (sem o plugin), então confere rotas, `summary`, segurança e envelope de erro — o que o plano pede —, não os limites de schema; estes foram conferidos no artefato exportado.
  - Context7: `/nestjs/docs.nestjs.com` (só documenta o caminho SWC `--type-check` para o arquivo de metadata; a API programática do `PluginMetadataGenerator` foi conferida no `.d.ts` instalado do `@nestjs/cli`).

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
