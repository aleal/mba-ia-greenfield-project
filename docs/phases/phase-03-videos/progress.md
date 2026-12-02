# phase-03-videos — Progress

**Status:** completed
**SIs:** 26/26 completed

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
  - **Ajuste pós-lote (revisão do TD-02, 2026-12-02):** `EntityTooSmall` no `CompleteMultipartUpload` passa a responder `400 INVALID_UPLOAD_PARTS` com o vídeo em `draft` (antes caía em `503 STORAGE_UNAVAILABLE`). `mapS3Error` mapeia `EntityTooSmall` → `InvalidMultipartPartsError`, o mesmo caminho de `InvalidPart`/`InvalidPartOrder`. Testes: `storage.errors.spec.ts` +1 (14/14) e `test/videos-upload-complete.e2e-spec.ts` +1 contra o MinIO real (duas partes de 1 KiB num upload de `totalParts = 2` → o MinIO rejeita com `EntityTooSmall` → `400 INVALID_UPLOAD_PARTS`, linha em `draft`, `size_bytes` nulo, nenhum job) — 9/9 E2E do complete.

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
  - **Ajuste pós-lote (spec 1.4 alinhado ao plano, 2026-12-02):** o texto do cenário 1.4 de `specs/videos-reprocess.plan.md` passou a dizer que, depois do `503`, o vídeo fica com `processing_attempt = n + 1` (a compensação não reverte o contador) e que o reprocess seguinte enfileira `{videoId}-{n + 2}`. O E2E já conferia exatamente isso (tentativa 2 após a falha, job `{videoId}-3`); 11/11 E2E do reprocess verdes. O AC #4 do SI-03.18 no plano ainda escreve `{videoId}-{n + 1}` — fica para um ajuste de plano (não editado aqui, o plano é o contrato).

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
- **Status:** completed
- **Tests:** 5/5 passing (worker.module.spec.ts — 1 compilação; scratch-dir.service.integration-spec.ts — 4 sobre diretório real em `mkdtemp`: limpeza no boot de arquivos/diretórios/ocultos, criação da raiz ausente, `{videoId}-2/` × `{videoId}-3/` com `remove` só do indicado, `remove` idempotente). Regressão do refactor do `AppModule`: `test/videos-status.e2e-spec.ts` + `test/app.e2e-spec.ts` 5/5. ACs de infra verificados manualmente: `video-worker` Up, sem portas publicadas, log "Video worker started"; `ffprobe -version` rc=0 no container; `leftover.txt` + `x-1/` deixados no scratch somem no restart ("Scratch cleared: 2 leftover entries"); o volume `worker-scratch` só está montado no `video-worker` (`nestjs-api` só tem o bind de `/home/node/app`); job adicionado a `video-processing` com o worker parado e um contexto do `AppModule` no ar continua `waiting` após 5 s. `tsc --noEmit` 0, ESLint dos arquivos tocados limpo.
- **Observations:**
  - **Configuração raiz compartilhada:** `ConfigModule.forRoot` (namespaces + `envValidationSchema`) e `TypeOrmModule.forRootAsync(databaseConfig)` foram extraídos para `src/config/root-imports.ts` (`rootConfigModule()` / `rootTypeOrmModule()`), usados pelo `AppModule` e pelo `WorkerModule` — "o mesmo do `AppModule`" sem duplicação. Sem mudança de comportamento no `AppModule`.
  - **Bug de wiring encontrado pelo teste de compilação:** com `autoLoadEntities`, o worker só via `Video` (do `VideoStateModule`) e o `DataSource` falhava com `Entity metadata for Video#channel was not found` (e o TypeORM entrava no loop de retry, travando o Jest). O `WorkerModule` registra `TypeOrmModule.forFeature([Channel, User])` só para completar o grafo de relações.
  - **Build isolado do worker:** `start:worker` = `nest start --watch --path tsconfig.worker.json --entryFile worker/main`, com `outDir` `dist-worker/` (e `tsBuildInfoFile` próprio), porque o `deleteOutDir: true` do `nest-cli.json` faria o worker e um `start:dev` da API apagarem o `dist/` um do outro no bind mount compartilhado. `start:worker:prod` = `node dist/worker/main`. `/dist-worker` no `.gitignore`.
  - **`Dockerfile.dev`:** cria `/var/lib/streamtube/scratch` com dono `node` antes do `USER node`; sem isso o volume nomeado nasce `root` e o worker não consegue escrever. A imagem do `nestjs-api` também passa a ter o diretório vazio (o volume não é montado lá).
  - **Conexão do consumidor (atenção para o SI-03.25):** o explorer do `@nestjs/bullmq@12` cria o `Worker` com as `opts` da fila registrada (`getQueueToken`) quando ela existe — e a fila do `QueueModule` tem `enableOfflineQueue: false` (fail-fast do produtor). A doc do BullMQ recomenda deixar o offline queue ligado nos workers. Mantido o `QueueModule` no `WorkerModule` como o plano pede; o mesmo mecanismo faz o consumidor herdar o `prefix` da fila de teste nos testes. Se a fila de consumo precisar de conexão própria, fica como ajuste de plano.
  - Os Dockerfiles de produção ficaram registrados como adiados (tarefa de backlog separada) em `nestjs-project/CLAUDE.md` → "Video worker"; não há arquivo de backlog no repositório.

### SI-03.23 — Implementar ffprobe e a análise do probe (aceitação, seleção de streams e metadados)
- **Status:** completed
- **Tests:** 24/24 passing (probe-analysis.spec.ts — 17 unit: aceite com metadados, capa no `index` 0 + faixa real no 1 → `idxVideo = 1` e metadados do stream 1, só capa / só áudio → `NO_VIDEO_STREAM`, sem áudio → `idxAudio`/`audioCodec` nulos, duração `0`/negativa/ausente/`N/A` → `NO_VIDEO_STREAM`, 5 `format_name` fora da allowlist → `UNSUPPORTED_FORMAT`, formato checado antes dos streams, `matroska,webm` literal, `bitRate` nulo; ffprobe.integration-spec.ts — 7 com ffprobe real sobre as fixtures no bucket de teste do MinIO via `presignInternalRead`: `h264-aac.mp4` (mp4 literal, h264/aac, 320×180, 2 s ±0,1), `vp9-opus.webm` (`matroska,webm`, vp9/opus), `audio-only.m4a`/`cover-art-only.m4a` → `NO_VIDEO_STREAM`, `image.jpg` → `UNSUPPORTED_FORMAT`, `truncated.mp4` e objeto inexistente → `FfprobeFailedError`). `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - Context7 não consultado para este SI: não há biblioteca envolvida — `ffprobe` é a CLI do ffmpeg 5.1 da imagem, chamada por `node:child_process.execFile` (promisificado, sem shell) com `-v error -print_format json -show_format -show_streams <url>`; o formato do JSON foi conferido rodando o ffprobe sobre as fixtures no container.
  - **PB-17 (origem do `bit_rate`):** seguido o Data Model, que já registra a resolução (`format.bit_rate`, convertido para inteiro); `null` quando ausente ou não numérico.
  - Stream de vídeo real sem `width`/`height`/`codec_name` também é tratado como `NO_VIDEO_STREAM` (sem esses campos não há metadados obrigatórios do `ready`).
  - `maxBuffer` do `execFile` em 16 MiB (o padrão de 1 MiB pode estourar com muitos streams); `ACCEPTED_FORMAT_NAMES` exportado de `probe-analysis.ts`.

### SI-03.24 — Implementar ffmpeg do worker (thumbnail e playback.mp4)
- **Status:** completed
- **Tests:** 24/24 passing (ffmpeg-args.spec.ts — 17 unit: posição do frame em 5 durações (< 1 s → `0`, ≥ 1 s → 10%), `-ss` antes de `-i`, `-map` do `idxVideo`, um frame, filtro `scale='min(1280,iw)':-2`, `canRemux` em 5 combinações, remux com `-c copy` + `+faststart`, transcode `libx264 veryfast crf 23` + AAC 128k, mapeamento exato por índice, sem áudio → só `-map` do vídeo e sem `-c:a`; ffmpeg.integration-spec.ts — 7 com ffmpeg real sobre fixtures no MinIO via URL interna: `h264-aac.mp4` (sem faststart na entrada) → MP4 H.264/AAC com `moov` antes de `mdat` e `bit_rate`/`profile` do vídeo inalterados (remux), `vp9-opus.webm` → H.264/AAC faststart de 2 s ±0,1, entrada sem áudio → MP4 só com vídeo, thumbnail JPEG decodificável 320×180, capa no `index` 0 → playback e thumbnail do stream 1, ffmpeg rc 0 sem saída → `FfmpegFailedError`, entrada ilegível → `FfmpegFailedError`). Verde em 2 execuções seguidas. `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - Context7 não consultado: nenhuma biblioteca — CLI `ffmpeg` 5.1 da imagem via `execFile` assíncrono, sem shell; flags conferidas executando o ffmpeg nas fixtures dentro do container.
  - **ffmpeg pode sair com código 0 sem escrever a saída** ("Output file is empty, nothing was encoded", ex.: seek além do fim ou frame não decodificável). `runFfmpeg` confere que o arquivo de saída existe e não está vazio; senão lança `FfmpegFailedError` (erro transitório, como a saída ≠ 0). Coberto por teste (seek em 100 s numa entrada de 2 s).
  - **Entrada "capa no `index` 0" do teste:** nem o muxer MP4 nem o Matroska do ffmpeg 5.1 mantêm um `attached_pic = 1` no índice 0 (o MP4 move a capa para o fim; no MKV vira anexo). O teste monta um MP4 com uma faixa MJPEG 64×64 comum no índice 0 e passa `idxVideo = 1` — o que esta camada garante é mapear o índice que a análise escolheu; a regra de pular `attached_pic` está coberta no `probe-analysis.spec.ts` (SI-03.23). Um MKV com faixa MJPEG no índice 0 deixava o seek de entrada sem frame ("keyframes not correctly marked"), o que expôs o caso de saída vazia acima.
  - `MediaSelection` (= `idxVideo`/`idxAudio`/`metadata` do aceite do probe) é a entrada dos construtores; constantes do thumbnail e do transcode exportadas de `ffmpeg-args.ts`. Thumbnail com `-q:v 2` e `-f image2`; playback com `-f mp4` explícito.

### SI-03.25 — Implementar VideoProcessor (consumo do job, saídas e transições finais)
- **Status:** completed
- **Tests:** 25/25 passing (video.processor.spec.ts — 19 unit com dependências mockadas: guarda de início em 4 casos (vídeo ausente, `ready`, `failed`, tentativa antiga) sem scratch/storage/escrita, aceite com saídas e `markReady(id, attempt, …)`, uploads antes do update, `markReady` com 0 linhas → descartado sem erro, rejeição `NO_VIDEO_STREAM` com delete e `UnrecoverableError`, delete falhando mantém o `UnrecoverableError`, `markFailed` com 0 linhas → sem delete e sem erro, falha do probe com original legível → `UNSUPPORTED_FORMAT`, com o 2º `HeadObject` falhando → transitório, transitório nas execuções 1 e 2 sem marcar, última execução → `PROCESSING_ERROR` antes de relançar, `isLastAttempt` em 4 casos; video.processor.integration-spec.ts — 6 contra Postgres + MinIO + ffmpeg reais com `process` chamado com jobs de teste: `h264-aac.mp4` → `ready` com metadados, chaves e objetos `video/mp4`/`image/jpeg`; tentativa ≠ `processing_attempt` e vídeo fora de `processing` → sucesso sem tocar linha nem storage; `audio-only.m4a` → `NO_VIDEO_STREAM`, original removido, `UnrecoverableError`; `truncated.mp4` → `UNSUPPORTED_FORMAT`; original ausente → transitório nas execuções 1 e 2 e `PROCESSING_ERROR` na 3ª; em todos, o scratch fica vazio depois do job). Suíte `src/worker` inteira 78/78. `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - Context7: `/nestjs/docs.nestjs.com` (`@Processor(name, workerOptions)`, `WorkerHost`, `@OnWorkerEvent`, `createApplicationContext` + `enableShutdownHooks`) e `/taskforcesh/bullmq` (sem índice para `6.7.10`; servida a doc atual) — `UnrecoverableError`, `enableOfflineQueue`. Semântica de `attemptsMade` (falhas anteriores; `0` na 1ª execução) conferida no `job.d.ts` instalado.
  - **Smoke no container:** depois do restart do `video-worker`, o Redis mostra a conexão bloqueante do consumidor (`bzpopmin`); um job fantasma adicionado à fila real foi consumido pelo container e terminou `completed` com `returnvalue = skipped-stale-job`. Ou seja, o consumidor funciona herdando a conexão `enableOfflineQueue: false` da fila do produtor (ver observação do SI-03.22).
  - "Retentado até a 3ª tentativa" é verificado chamando `process` com `attemptsMade` 0, 1 e 2 e `opts` = `VIDEO_PROCESSING_JOB_OPTIONS`, sem passar pelo BullMQ — o backoff real (30 s + 60 s) deixaria o teste lento. O pipeline com o BullMQ real fica no E2E do SI-03.26.
  - Resultado do job (`returnvalue`) tipado como `VideoJobOutcome` (`ready` | `skipped-stale-job` | `discarded-final-update`), útil para diagnóstico na fila.
  - O `catch` do delete best-effort só registra em log, sem relançar — permitido pela regra `nestjs-services` para jobs em segundo plano; o job ainda termina com `UnrecoverableError(code)`.
  - Chaves das saídas: `playbackKeyFor` / `thumbnailKeyFor` adicionadas a `src/videos/videos.constants.ts`, ao lado de `originalKeyFor` (gravadas nas colunas pelo `markReady`; leitores continuam usando as colunas).
  - A falha transitória registra no log do worker a execução (`run n/3`) e a causa; o detalhe técnico nunca vai para a linha do vídeo.
  - **Falhas de infraestrutura simuladas pela infraestrutura (instrução do usuário, mesmo padrão dos SIs 03.7–03.18):** nenhum código da aplicação mockado nos testes de integração. O cenário transitório usa um original realmente ausente do MinIO (`HeadObject` → 404 real); a falha do probe usa `truncated.mp4` real. Os ramos "storage fora no 2º `HeadObject`" e "delete best-effort falhando" ficaram no teste unitário, porque não há como derrubar o storage só entre duas chamadas do mesmo job sem mockar; se for preciso cobri-los na integração, o caminho é o `createTestS3ClientUnreachableFor(...)` do SI-03.17 aplicado ao `STORAGE_S3_CLIENT.INTERNAL`.

### SI-03.26 — E2E do pipeline completo (upload → processamento → streaming e download)
- **Status:** completed
- **Tests:** 3/3 passing (test/videos-pipeline.e2e-spec.ts: caminho feliz `h264-aac.mp4` — initiate → part-urls → `PUT` direto no MinIO → complete `202` → `GET /videos/:slug` até `ready` com duração ≈ 2 s, 320×180, `h264` → playback com `Range: bytes=0-1023` → `206` de 1024 bytes → download `200` com `Content-Disposition: attachment; filename="{slug}.mp4"`; dois initiates seguidos → slugs diferentes, cada um resolve só o próprio vídeo; `not-video.pdf` → complete `422 INVALID_CONTENT`, vídeo `failed` + `INVALID_CONTENT`, nenhum job). Verde em 4 execuções seguidas, ~3,5 s por execução, Jest encerra sem handles abertos. `tsc --noEmit` 0, ESLint limpo. **Regressão do lote (SI-03.22–26 + as duas correções):** `npm test -- --runInBand` 46 suítes / 459 testes; `npm run test:e2e -- --runInBand` 12 suítes / 110 testes — tudo verde.
- **Observations:**
  - O consumidor roda no mesmo processo do teste com o **`WorkerModule` real** (`Test.createTestingModule({ imports: [WorkerModule] })` + `init()`), sobrescrevendo só o bucket (`TEST_BUCKET`), o `scratchDir` (`mkdtemp`) e o token da fila por uma `Queue` sob `TEST_QUEUE_PREFIX` sem `enableOfflineQueue: false` — o explorer do `@nestjs/bullmq` cria o `Worker` com a conexão e o `prefix` dessa fila, então o job do complete (enfileirado pela fila de teste da API) é consumido pelo BullMQ real, sem tocar as chaves `bull:` da aplicação.
  - AC "bytes só entre cliente e MinIO": a URL da parte é conferida contra a origem de `S3_PUBLIC_ENDPOINT` (não a API), o `PUT` vai pelo `sendPresignedRequest`, e todo corpo enviado à API é registrado — o maior tem < 1 KiB, contra um arquivo de > 10 KiB.
  - Espera do `ready` por polling de `GET /videos/:slug` (250 ms, teto de 30 s); na prática < 1 s.
  - **Fora do escopo (pré-existente):** `npm run test:e2e` é `jest --config ./test/jest-e2e.json`, **sem** `--runInBand` (nem `maxWorkers: 1` no `jest-e2e.json`), embora o `nestjs-project/CLAUDE.md` diga que já está configurado e os Deliverables usem esse comando. Rodado sem a flag, as suítes compartilham banco/bucket em paralelo e 49 de 110 testes falham (inclusive `auth.e2e-spec.ts`); com `-- --runInBand`, 110/110. O script já estava assim no `HEAD`. Vale uma tarefa separada (adicionar `--runInBand` ao script ou `maxWorkers: 1` ao config).
  - Verificação final da fase (build, lint global, suítes completas pelos comandos dos Deliverables) não executada nesta sessão — fica para o próximo passo do `/implement`.

## Ajustes pré-verificação final

### Ajuste 1 — Scripts de teste com `--runInBand`
- **Status:** completed
- **Tests:** `npm test` 48 suítes / 461 testes e `npm run test:e2e` 12 suítes / 110 testes, ambos sem flags extras — verdes.
- **Observations:**
  - `package.json`: `"test": "jest --runInBand"` e `"test:e2e": "jest --config ./test/jest-e2e.json --runInBand"`. Resolve o item fora de escopo registrado no SI-03.26 (49 de 110 e2e falhando sem a flag). O comando `npm test -- --runInBand` dos Deliverables continua válido (flag repetida é inócua).

### Ajuste 2 — Conexão Redis do worker (recomendação do BullMQ para `Worker`)
- **Status:** completed
- **Tests:** 10/10 passing nos arquivos afetados (`queue-consumer.module.spec.ts` novo — fila registrada com `maxRetriesPerRequest: null` + `enableOfflineQueue: true`; `worker.module.spec.ts` — a fila do `WorkerModule` tem a conexão de consumidor; `worker.module.integration-spec.ts` novo — `WorkerModule` real, com o Redis atrás de um proxy TCP derrubado e religado: job enfileirado com o Redis "fora" fica `waiting` e é consumido pelo mesmo worker quando o Redis volta (`skipped-stale-job`); `queue.module.spec.ts` e testes do produtor inalterados e verdes — produtor segue com `enableOfflineQueue: false`, PB-13). `tsc --noEmit` 0, ESLint limpo.
- **Observations:**
  - Context7: `/taskforcesh/bullmq` (sem índice para 6.7.10; doc atual) — "Going to production": `enableOfflineQueue` desligado só na `Queue`, mantido nos `Worker`s; `maxRetriesPerRequest: null` nos workers. `/nestjs/docs.nestjs.com` — override de conexão por fila no `registerQueueAsync`. No `@nestjs/bullmq` 12.0.2 instalado, o explorer cria o `Worker` com `queueOpts.connection` da fila registrada + as opções estáticas do `@Processor` (que não podem injetar `queueConfig`).
  - Solução: `src/queue/redis-connection.ts` (`producerRedisConnection` / `consumerRedisConnection`), `QueueModule` usa a do produtor (inalterado no comportamento), e o novo `QueueConsumerModule` (`src/queue/queue-consumer.module.ts`) registra `video-processing` com a do consumidor. O `WorkerModule` importa `QueueConsumerModule` no lugar de `QueueModule` — o worker não precisava do `VideoProcessingProducer`. O e2e do pipeline passou a usar `consumerRedisConnection` na fila de consumo de teste.
  - **Bug real confirmado (não só conformidade com a doc):** com a conexão herdada (`enableOfflineQueue: false`), durante uma queda do Redis o loop do `Worker` recebe `Stream isn't writeable and enableOfflineQueue options is false` de forma síncrona e gira (~100 mil erros/s), estrangulando o event loop — o timer de reconexão do ioredis nunca dispara e o worker não volta. Com a conexão de consumidor, o job é concluído ~0,5 s depois de o Redis voltar. Revertendo temporariamente o `WorkerModule` para `QueueModule`, o novo teste de integração trava (morto por `timeout` aos 90 s; o próprio timeout do Jest não dispara com o event loop preso) — ou seja, o teste detecta a regressão, mas falha por travamento, não por asserção.
  - **Falha de infraestrutura simulada pela infraestrutura (instrução do usuário):** a queda do Redis é real do ponto de vista do cliente — `src/test/redis-outage-proxy.ts` é um proxy TCP no processo de teste na frente do serviço `redis` do Compose; `stop()` derruba as conexões abertas e recusa novas, `start()` volta a aceitar na mesma porta. Nenhum código da aplicação mockado e o `redis` compartilhado não é reiniciado pelo teste. O proxy escuta em `0.0.0.0` e o worker o alcança pelo hostname do container (`os.hostname()`), não por `localhost`. Um `CLIENT KILL` nas conexões do worker não serviu para o teste: a reconexão é imediata e as duas configurações sobrevivem — só uma janela de indisponibilidade distingue.
  - Smoke no container real: após `docker compose restart redis`, um job fantasma na fila `video-processing` foi consumido pelo `video-worker` (`completed`, `skipped-stale-job`), sem nenhum `isn't writeable` no log.

### Ajuste 3 — Documentação de IA (CLAUDE.md da raiz e do nestjs-project)
- **Status:** completed
- **Tests:** no tests (documentação) — cada arquivo, comando, variável e comportamento citado foi conferido no código, no `compose.yaml`, no `.env.example` e no `package.json`.
- **Observations:**
  - Raiz: fila = BullMQ sobre Redis 7.4 (serviço `redis`); worker = serviço `video-worker`, entrypoint `nestjs-project/src/worker/main.ts`, ffprobe/ffmpeg; API presigna URLs (bytes não passam por ela); storage = MinIO local (`minio`). Corrigidas também duas afirmações que não batiam com o código: a lista de módulos citava `comments` (inexistente) e o banco citava comments/likes (não implementados).
  - nestjs-project: seções novas "Videos" (módulo e arquivos, tabela de endpoints com método/path/status/auth, ciclo de status), "Object storage" (Chainguard, `storage-init`, buckets app/teste, chaves, endpoints interno/público, TTLs) e "Queue" (nome, job, payload, job id, retries/backoff, lock, produtor/consumidor e conexões); "Video worker" ampliado (ffprobe/ffmpeg, regras de remux/transcode/thumbnail, processor, conexão Redis); "Test execution" e lista de comandos corrigidos (scripts já com `--runInBand`, `test:integration`, `openapi:export`, infraestrutura real, simulação de falhas). Os serviços novos do Compose já estavam listados e continuam corretos.
  - **Fora do escopo:** `docs/diagrams/software-arch.mermaid` ainda tem `ContainerQueue(queue, "Message Queue", "TBD", ...)` — vale uma tarefa `docs/*` separada para alinhar o diagrama.

## Verificação final (dentro do container `nestjs-api`)

- `npm run build` → exit 0
- `npm test` (`jest --runInBand`) → 48 suítes / 461 testes, todos passando (17,8 s)
- `npm run test:e2e` (`jest --config ./test/jest-e2e.json --runInBand`) → 12 suítes / 110 testes, todos passando (19,3 s), sem handles abertos
- `npx tsc --noEmit` → exit 0
- `npm run lint` → exit 0, sem warnings/erros, sem arquivos alterados pelo `--fix`
- Deliverables por SI: SIs 03.1–03.26 `completed` acima.
