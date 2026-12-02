---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-01
scope_description: "Backend for video upload and processing: processing queue, resumable upload of up to 10GB straight to S3-compatible storage, bucket/key layout, video worker (ffprobe/ffmpeg), unique video URL, streaming and download delivery, and the video status lifecycle including failure handling."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — receives the video module (API endpoints for upload initiation, completion and delivery), the video worker (a separate process/container from the same codebase), and the new infrastructure in `compose.yaml` (object storage plus a queue backend). Every TD below covers it.
- `next-frontend/` — the video UI (upload screen, player) is **out of scope for this phase** by explicit user decision. No TD targets it. TDs marked `Cross-layer` (TD-02, TD-08, TD-09, TD-10, TD-11) define the contract the frontend will consume in a later phase. They are decided here so the backend contract is stable before any UI is built.

**Constraint inherited from the architecture (`docs/diagrams/software-arch.mermaid`), not reopened:** object storage is S3-compatible (MinIO locally in Docker, S3 in production). The TDs below decide only *how* to use it.

**Inherited decisions that apply:** `@nestjs/config` + `registerAs` namespaced configs + Joi env validation (phase-01 TD-01..03). This means a new `storage.config.ts` / `queue.config.ts` and new keys in `env.validation.ts`. Also inherited: the custom domain exception filter as the error contract (phase-02 TD-07), and `@nestjs/swagger` + exported `openapi.json` (openapi-docs-nestjs TD-01/02).

---

## TD-01: Processing Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the queue as "TBD". The API publishes a job once an upload completes, and the worker consumes it. Jobs are **long-running** (ffprobe plus an optional remux/transcode of a file up to 10GB can take minutes) and must survive worker crashes, retry with backoff, and not be enqueued twice for the same video. The choice also adds (or avoids) a new service in `compose.yaml`.

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Redis-backed queue with an official Nest integration (`BullModule.forRoot/registerQueue`, `@Processor` + `WorkerHost`). Native `attempts` + exponential `backoff` (with jitter), custom `jobId` for deduplication (a job with an existing id is ignored), lock renewal plus a stalled-job checker for crashed workers, and `job.updateProgress()`.
- **Pros:** Nest's documented queue path, so `implement` has first-party docs to follow. It covers everything this phase needs: retries, dedup by `jobId = videoId`, stalled recovery and progress reporting. Redis can later back `@nestjs/throttler` storage (phase-02 TD-08) when the API scales horizontally.
- **Cons:** Adds Redis to the stack (a new compose service, plus a managed Redis in prod). Redis must be configured with `maxmemory-policy noeviction`, or jobs can be evicted silently. Queue state lives outside Postgres, so "enqueue job" and "update video row" are not atomic (mitigated by idempotent jobs, see TD-12).

### Option B: pg-boss (PostgreSQL as the queue)
- Job queue implemented on Postgres tables using `SKIP LOCKED`. Supports retries with backoff, expiration (`expireInSeconds`) and singleton/dedup keys.
- **Pros:** **Zero new infrastructure**, since Postgres 17 is already in compose and prod. A job can be enqueued in the **same transaction** that updates the video row, so there is no lost-job or ghost-job window. One fewer moving part to operate.
- **Cons:** No official Nest module (manual provider and lifecycle wiring, or a community wrapper). Recent majors moved fast (v10 changed the worker callback signature to arrays; v11 required an index rebuild; v12 needs Node ≥ 22.12, which is fine on the `node:25` image). Polling adds load to the primary DB. Long jobs need an explicit expiration tuned to the worst-case processing time.

### Option C: RabbitMQ (`amqplib` / `@nestjs/microservices` RMQ transport)
- A real message broker with ack/nack, DLX for dead-lettering, and per-message TTL.
- **Pros:** Battle-tested broker semantics, and the language-agnostic protocol would allow a non-Node worker in the future.
- **Cons:** The heaviest option to operate. Retry with backoff is not built in (it needs DLX + TTL plumbing). The Nest RMQ transport is RPC/event oriented rather than job oriented, so job progress, dedup and stalled detection must be built by hand. Overkill for a single job type.

**Recommendation:** **Option A (BullMQ + Redis)** — this is the job-queue path NestJS documents first-party. Dedup via `jobId`, retries with backoff and stalled-job recovery come out of the box, and those are exactly the failure modes of minutes-long FFmpeg jobs. The cost is one Redis container. **Honest note:** pg-boss (B) is a strong alternative if you'd rather not add Redis. It trades official integration for transactional enqueue and zero new infra, and for a single job type at MBA scale it is a legitimate choice.

**Decision:** A (BullMQ + Redis via `@nestjs/bullmq`)

**Libraries:** @nestjs/bullmq, bullmq

**Revisions:**

- 2026-12-01 — Fixa a falha de enfileiramento após a transição para `processing` (AMB-13), opção (a) + AOF: a ordem das escritas é (1) update condicional no Postgres para `processing`, (2) `add` do job no BullMQ. Se o `add` falhar (Redis fora do ar ou timeout), a API faz um **update condicional compensatório** (só aplica se o vídeo ainda estiver em `processing`) de volta ao estado anterior — `processing → draft` no complete (TD-02/TD-11 transição (1)); `processing → failed` com `processing_error_code = PROCESSING_ERROR` no reprocessamento (TD-12) — e responde **503** com código de domínio `QUEUE_UNAVAILABLE` (envelope de phase-02-auth/TD-07), para o cliente tentar de novo. O serviço Redis do Compose sobe com **persistência AOF** (`appendonly yes`) e volume, para os jobs aceitos sobreviverem a um restart. A perda de um job já aceito fora desses casos é risco aceito e documentado. _Rationale:_ BullMQ não oferece enqueue transacional com o Postgres; a compensação mantém a máquina de estados fechada de TD-11 sem outbox nem sweeper, e o AOF cobre o caso residual de restart do Redis.
- 2026-12-01 — Ajusta o alvo da compensação de enfileiramento no **complete** (IC-4), opção (b), substituindo o `processing → draft` da revisão AMB-13 acima: se o `add` do job falhar depois do `CompleteMultipartUpload` e do update condicional `draft → processing`, o update condicional compensatório (só aplica se o vídeo ainda estiver em `processing`) leva o vídeo para **`failed` com `processing_error_code = PROCESSING_ERROR`** — transição (4) `processing → failed` de TD-11, já permitida — e **não** de volta para `draft`. A resposta continua **503** `QUEUE_UNAVAILABLE`. O objeto montado permanece no storage na chave de TD-03; o cliente se recupera pelo endpoint de reprocessamento de TD-12 (o vídeo fica elegível por ter `PROCESSING_ERROR`), que já tem a sua própria compensação de enqueue (volta a `failed` + `PROCESSING_ERROR`). Nenhum reenvio de bytes é necessário. Um novo complete sobre esse vídeo cai na regra de TD-02 (revisão AMB-11) para vídeo fora de `draft` → 409 `VIDEO_NOT_IN_UPLOAD`. A compensação do reprocessamento (TD-12, revisão AMB-13) fica inalterada. _Rationale:_ depois do `CompleteMultipartUpload` o `uploadId` já foi consumido; voltar para `draft` faria o complete repetido receber `NoSuchUpload` → 410 `UPLOAD_EXPIRED` e forçaria o reenvio de até 10 GiB por uma falha transitória do Redis (contrariando TD-12), além de deixar o objeto montado órfão. Levar para `failed` + `PROCESSING_ERROR` reaproveita o objeto e o caminho de reprocessamento existente, sem nova transição na máquina de estados.
- 2026-12-01 — Fixa o limite de tempo do enfileiramento (PB-13): o `add` do job no BullMQ tem limite de **5000 ms**, configurável por **`QUEUE_ENQUEUE_TIMEOUT_MS`** (inteiro positivo, em milissegundos, padrão `5000`, validado no schema Joi do `ConfigModule` como as demais chaves de phase-01-configuracao-base). Estourado o limite ou com erro de conexão, a API trata o `add` como falho, aplica a compensação das revisões AMB-13 e IC-4 desta TD (complete e reprocessamento terminam em `failed` + `PROCESSING_ERROR`) e responde **503** `QUEUE_UNAVAILABLE`. A conexão Redis do **produtor** (a `Queue` usada pela API) usa **`enableOfflineQueue: false`**, para o `add` falhar na hora quando o Redis está fora em vez de ficar retido no cliente à espera da reconexão. Um `add` que estoura o limite mas chega a ser aplicado no Redis vira job "fantasma" e é descartado pela guarda de tentativa (revisões AMB-14 de TD-12 e de TD-15). _Rationale:_ o cliente ioredis do BullMQ, por padrão, guarda comandos enquanto reconecta e pode esperar sem fim; sem limite e sem `enableOfflineQueue: false` a requisição do complete ou do reprocessamento ficaria pendurada e a compensação nunca rodaria.
- 2026-12-01 — Fixa a imagem do Redis no Compose (P-1): o serviço `redis` usa a imagem oficial **`redis:7.4-alpine`** (tag fixada, conferida com `docker pull` no smoke), com **`appendonly yes`** e **volume nomeado** para os dados. _Rationale:_ o plan-build não tinha imagem nem persistência fixadas; tag fixa evita drift entre máquinas, e o AOF já assumido na revisão AMB-13 só vale se estiver ligado e com o diretório de dados num volume.
- 2026-12-01 — Fixa as variáveis de ambiente da conexão Redis do BullMQ (PB-15): **`REDIS_HOST`** (string, padrão **`redis`**, o nome do serviço no Compose) e **`REDIS_PORT`** (porta, padrão **`6379`**), validadas no schema Joi do `env.validation` como as demais chaves de phase-01-configuracao-base, e lidas pelo `queue.config.ts` (`registerAs('queue', ...)`) para montar a `connection` de produtor e worker. Não se usa `REDIS_URL`. _Rationale:_ segue a convenção host/porta separados já usada no projeto (`DB_HOST`/`DB_PORT`, `MAIL_HOST`/`MAIL_PORT`), e o padrão no nome do serviço do Compose respeita a regra de rede Docker do projeto; a proposta `REDIS_URL=redis://redis:6379` registrada em library-refs fica descartada.

---

## TD-02: Upload Protocol for up to 10GB with Resume

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** A 10GB upload must not tie up the API (memory, event loop, connection slots), and per the project-plan attention point it must **resume after a connection failure**. The protocol is a handshake that lives on both sides: the backend endpoints built now, and the frontend uploader built later. The video's draft row must be created when the upload *starts* (capability "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload").

**Options:**

### Option A: S3 multipart upload with presigned part URLs (direct-to-storage)
- `POST /videos/uploads` validates the declared size (≤ 10GB) and MIME type, creates the draft video row and calls `CreateMultipartUpload`. It returns `uploadId`, `partSize` and presigned `UploadPart` URLs. The client PUTs the parts **straight to S3/MinIO**, in parallel. To resume, the client calls `GET /videos/:id/upload/parts` (the API runs `ListParts`) and re-uploads only the missing parts. `POST /videos/:id/upload/complete` calls `CompleteMultipartUpload`, then enqueues the processing job.
- **Pros:** **Zero video bytes pass through the API**, so the API load is a few small JSON calls per upload no matter the file size. Resume is native to S3 (parts persist server-side until completed or aborted). Parallel parts mean better throughput. Works the same way on MinIO and S3.
- **Cons:** More client logic (chunking, parallelism, ETag bookkeeping). The bucket needs **CORS exposing `ETag`**. Presigned URLs depend on a storage host the browser can reach (see TD-04). Abandoned multipart uploads consume storage until a lifecycle rule aborts them (see TD-12). Part content is `UNSIGNED-PAYLOAD` in presigned URLs, so integrity needs per-part checksums if desired.

### Option B: tus protocol via `@tus/server` + `@tus/s3-store` mounted in the API
- The open resumable-upload protocol. The API hosts a tus endpoint, the client uses `tus-js-client`, and the server streams the chunks into S3 multipart internally.
- **Pros:** A standardized resume protocol with a mature client library (offset negotiation, retries, pause and resume for free). Less custom handshake code on both sides. The protocol is documented, so it is easy to explain.
- **Cons:** **All 10GB flow through the API process**. It streams, so memory stays bounded, but API bandwidth and connections scale with uploads, which directly conflicts with "sem impacto na performance". Upload state must be shared if the API runs more than one replica. It adds an Express-mounted, non-Nest handler and another protocol to learn. The S3 store does not support the tus checksum extension.

### Option C: Single streaming `multipart/form-data` POST through the API
- The API pipes the request (busboy) into `@aws-sdk/lib-storage` `Upload`, which streams to S3 multipart.
- **Pros:** The simplest client (one form POST) and the least code.
- **Cons:** **No resume**: a dropped connection at 9.5GB restarts from zero, which fails the attention point outright. All bytes go through the API. Long-lived requests run into proxy and load-balancer timeouts.

**Recommendation:** **Option A (presigned multipart, direct-to-storage)** — it is the only option that satisfies both requirements at once. The API never touches the bytes (no performance impact), and S3 multipart gives resume natively. Contract parameters: fixed `partSize` of 64 MiB (10GB ≈ 160 parts, well under S3's 10,000-part limit and above its 5 MiB minimum). Per-part presigned URLs are issued in batches with a short TTL (e.g. 1h) and re-requestable on resume. Completion is triggered **by the client** calling the complete endpoint. After completing, the API runs `HeadObject` and rejects the upload if the size exceeds 10GB, which closes the gap that presigned parts cannot enforce total size. tus (B) is the better choice only if the API is *meant* to sit in the data path.

**Decision:** A (S3 multipart with presigned part URLs, direct-to-storage — the API never receives video bytes)

**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**

- 2026-12-01 — Fixa o dono e o payload do pré-cadastro (AMB-3): o vídeo pertence ao **Channel** (FK `channel_id` → `channels`), resolvido a partir do usuário autenticado (relação 1:1 de phase-02-auth). Campos obrigatórios no initiate: `title` (1–100 caracteres), `fileName`, `contentType` (allowlist de TD-13) e `sizeBytes` (1 byte a 10 GiB). Descrição, categoria e thumbnail customizada ficam para a fase 04. _Rationale:_ escolher o dono errado forçaria migração na fase 04 (Gerenciamento de Vídeos e Canal); o canal é a entidade dona do conteúdo.
- 2026-12-01 — Fixa o critério mensurável de "sem impacto na performance" (AMB-5): (1) nenhum endpoint da API recebe os bytes do vídeo — o upload vai direto ao storage em partes pré-assinadas, e um teste e2e prova isso enviando as partes direto ao MinIO; (2) initiate, obtenção de URLs de partes e complete trafegam apenas metadados, com custo independente do tamanho do arquivo; (3) o limite de 10 GiB é validado no initiate (10 GiB + 1 byte → 400) e o tamanho de parte garante que 10 GiB cabem no limite de 10.000 partes do S3; (4) extração de metadados, thumbnail e normalização rodam no container do worker, nunca no processo da API. _Rationale:_ um E2E real de 10 GB é inviável em CI; o critério é estrutural e verificável com arquivos pequenos.
- 2026-12-01 — Fixa a regra de tamanho no complete (IC-3): após o `CompleteMultipartUpload`, a API faz `HeadObject` do objeto montado e rejeita o upload se o tamanho real for **maior que 10 GiB** ou **diferente do `sizeBytes` declarado no initiate**. A rejeição segue a transição `draft → failed` com `processing_error_code = INVALID_SIZE` (TD-11): objeto apagado, nenhum job enfileirado, resposta 422 com o código de domínio `INVALID_SIZE` — mesmo tratamento da rejeição por assinatura (`INVALID_CONTENT`, TD-13). A coluna `size_bytes` guarda o tamanho **real** lido no `HeadObject`, não o declarado. _Rationale:_ as URLs pré-assinadas de parte não limitam o tamanho de cada parte, então o limite de 10 GiB e o valor declarado só podem ser garantidos no complete; sem código e transição definidos, a rejeição não teria estado legal.
- 2026-12-01 — Fixa o contrato de retomada do upload (AMB-10), opção (b): a API expõe um endpoint de **listagem das partes já enviadas**, restrito ao dono do vídeo e disponível só enquanto `processing_status = draft`, que chama S3 `ListParts` sobre o `uploadId` guardado no vídeo e devolve, para cada parte, `partNumber`, `etag` e tamanho. Com isso o cliente retoma mesmo após fechar a aba ou perder o estado local: compara a lista com as partes do arquivo, pede novas URLs pré-assinadas só para as partes que faltam e as reenvia. No complete, o cliente envia `parts: [{ partNumber, etag }]` e a API chama `CompleteMultipartUpload` com essa lista (seguido do `HeadObject` da revisão IC-3). _Rationale:_ a retomada não pode depender de estado guardado no navegador; `ListParts` dá ao cliente a verdade do storage sem a API montar a lista sozinha, e o complete continua com a semântica padrão do S3.
- 2026-12-01 — Fixa o contrato de erro dos endpoints da sessão de upload — URLs de partes, listagem de partes e complete (AMB-11), opção (a), sem reabrir a máquina de estados de TD-11: (1) vídeo que não está em `draft` (`processing`, `ready` ou `failed`) → **409** com código de domínio `VIDEO_NOT_IN_UPLOAD`; o complete faz a transição `draft → processing` com **update condicional** (só aplica se o vídeo ainda estiver em `draft`), de modo que um segundo complete concorrente recebe esse mesmo 409. (2) Upload expirado/abortado pela regra de lifecycle de 2 dias (TD-12; S3 responde `NoSuchUpload` em `ListParts` / `UploadPart` / `CompleteMultipartUpload`) → **410** com código de domínio `UPLOAD_EXPIRED`; o vídeo **permanece em `draft`** (sem nova transição nem novo `processing_error_code`) e o cliente precisa iniciar um novo upload — a limpeza dessas linhas é a tarefa diferida da AMB-6. (3) `parts[]` rejeitado pelo S3 no complete (`InvalidPart` / `InvalidPartOrder`) → **400** com código de domínio `INVALID_UPLOAD_PARTS`; o vídeo **permanece em `draft`** e o cliente pode corrigir a lista e tentar de novo. Todas as respostas seguem o envelope de erro de phase-02-auth/TD-07. _Rationale:_ as resoluções AMB-6 e AMB-10 tornaram esses estados alcançáveis; sem contrato fixo, double-complete, upload expirado e partes inválidas cairiam em 500 genérico, e manter o vídeo em `draft` preserva o conjunto fechado de transições e códigos de TD-11.
- 2026-12-01 — Ajusta o item (2) da revisão AMB-11 (IC-5), opção (a): quando o S3 responder `NoSuchUpload` no complete (`CompleteMultipartUpload`), na listagem de partes (`ListParts`) ou na obtenção das URLs de partes, a API **relê o vídeo** antes de escolher a resposta. Se ele **não estiver mais em `draft`** (`processing`, `ready` ou `failed` — inclusive `failed` com `INVALID_SIZE` / `INVALID_CONTENT` deixado por um complete concorrente vencedor), responde **409** `VIDEO_NOT_IN_UPLOAD`, como no item (1). **Só se ainda estiver em `draft`** responde **410** `UPLOAD_EXPIRED`, e o vídeo continua em `draft`. A ordem fixa do complete (`CompleteMultipartUpload` → `HeadObject` → assinatura → update condicional → `add`, revisões IC-3 desta TD e IC-4 de TD-01) não muda. _Rationale:_ a chamada ao S3 roda antes do update condicional que arbitra a corrida, então o perdedor de um complete concorrente — ou um cliente repetindo o complete após queda de rede — recebe `NoSuchUpload` sobre um `uploadId` já consumido, e nada expirou. Reler o vídeo restaura a garantia da revisão AMB-11 (o segundo complete recebe 409) sem novo estado nem lock na máquina de estados de TD-11.
- 2026-12-01 — Ajusta a regra da revisão IC-5 (IC-6), opção (a): diante de `NoSuchUpload` (complete, listagem de partes ou URLs de partes), a API relê o vídeo. Se ele **não estiver mais em `draft`** → **409** `VIDEO_NOT_IN_UPLOAD`. Se **ainda estiver em `draft`**, a API faz `HeadObject` na chave do original (TD-03): se o objeto **existir**, outro complete concorrente já montou o upload e ainda não aplicou o update condicional → **409** `VIDEO_NOT_IN_UPLOAD`; se **não existir** → **410** `UPLOAD_EXPIRED` e o vídeo continua em `draft`. Sem lock nem nova coluna; a ordem fixa do complete (`CompleteMultipartUpload` → `HeadObject` → assinatura → update condicional → `add`) não muda. _Rationale:_ o perdedor de um complete concorrente pode reler o vídeo enquanto o vencedor ainda está entre o `CompleteMultipartUpload` e o update condicional (`HeadObject` + leitura da assinatura), vendo `draft` e respondendo 410 — o cliente iniciaria um novo upload enquanto o vídeo vai para `processing`. Um upload expirado/abortado nunca monta o objeto, então a presença do objeto distingue "consumido por concorrente" de "expirado"; um vencedor rejeitado por `INVALID_SIZE`/`INVALID_CONTENT` já deixou o vídeo em `failed`, coberto pela releitura.
- 2026-12-01 — Adia a configuração de CORS do bucket (o `ExposeHeaders: ETag` citado nos Cons da Option A) para a fase do frontend, junto com o uploader do navegador e a UI (AMB-1). **Nesta fase o bucket fica sem configuração de CORS**: as partes são enviadas por clientes fora do navegador (testes e2e, helper da revisão IC-1 de TD-14), que leem o `ETag` da resposta sem passar por CORS. _Rationale:_ só o JavaScript do navegador precisa que o `ETag` seja exposto via CORS, e o uploader do navegador está diferido junto com a UI. Configurar agora seria código sem consumidor e sem teste.
- 2026-12-01 — Fixa as rotas da API de vídeo (PB-1), todas endereçadas pelo **slug** de TD-08, nunca pelo UUID: `POST /videos` (initiate); `GET /videos/:slug` (status do dono, revisão AMB-9 de TD-11); `POST /videos/:slug/upload/part-urls` (URLs pré-assinadas de partes); `GET /videos/:slug/upload/parts` (listagem de partes, revisão AMB-10); `POST /videos/:slug/upload/complete`; `POST /videos/:slug/reprocess` (TD-12); `GET /videos/:slug/playback` e `GET /videos/:slug/download` (TD-10). _Rationale:_ as revisões anteriores descreviam os endpoints sem fixar a rota; o slug já é o identificador público do vídeo, e aceitar também o UUID criaria um segundo identificador para o mesmo recurso.
- 2026-12-01 — Fixa o formato das requisições e respostas da sessão de upload (PB-2), com JSON em camelCase: (1) **initiate** → `201` `{ video: VideoResponse, upload: { partSizeBytes, totalParts } }`, em que `VideoResponse` é o corpo do `GET /videos/:slug` (revisão AMB-9 de TD-11), `partSizeBytes = 67108864` (64 MiB) e `totalParts = ceil(sizeBytes / partSizeBytes)`; o `uploadId` do multipart **nunca** é exposto ao cliente. (2) **URLs de partes** → corpo `{ partNumbers: number[] }` com 1 a 100 itens por requisição, cada um inteiro entre 1 e `totalParts`, sem repetidos (fora disso é erro de validação da requisição); resposta `200` `{ parts: [{ partNumber, url }], expiresAt }`. (3) **listagem de partes** → `200` `{ parts: [{ partNumber, etag, sizeBytes }] }`, com todas as páginas do `ListParts` agregadas pela API. (4) **complete** → corpo `{ parts: [{ partNumber, etag }] }`; sucesso `202` com `VideoResponse` (`processingStatus: processing`). _Rationale:_ o plan-build não tinha envelope, nomes de campo nem limite de lote para os contratos de AMB-3/AMB-10; esconder o `uploadId` mantém o S3 como detalhe interno, e o lote de até 100 partes limita o trabalho de assinatura por requisição.
- 2026-12-01 — Fixa a persistência dos campos declarados no initiate (PB-4): o `sizeBytes` declarado vai para a coluna **`declared_size_bytes`** (`bigint`, not null), usada para derivar `totalParts` e para a comparação do complete (revisão IC-3); **`size_bytes` fica nulo em `draft`** e recebe o tamanho real lido no `HeadObject` do complete. `fileName` e `contentType` são **só validados** no initiate (allowlists de TD-13) e **não são persistidos**; o `contentType` é enviado como `ContentType` do `CreateMultipartUpload`. _Rationale:_ separar o declarado do real evita que `size_bytes` mude de significado ao longo da vida do vídeo; nome e tipo do arquivo não têm consumidor depois do initiate.
- 2026-12-01 — Nomeia a coluna do `uploadId` do multipart (PB-5): **`upload_id`** (`varchar`, not null). _Rationale:_ a revisão AMB-10 dizia só "`uploadId` guardado no vídeo"; todo vídeo nasce com uma sessão de upload aberta no initiate, então a coluna nunca fica vazia.
- 2026-12-01 — Fixa a validade das URLs pré-assinadas de parte (PB-6): **3600 s** por padrão, configurável por **`UPLOAD_PART_URL_TTL_SECONDS`** (Joi: inteiro, mínimo `60`, máximo `604800`), passada como `expiresIn` ao `getSignedUrl` do presigner público (TD-04). O `expiresAt` da resposta de URLs de partes é calculado a partir desse valor. _Rationale:_ a Recommendation dizia só "curta, ex.: 1 h"; 604800 s (7 dias) é o teto do SigV4, e o mínimo de 60 s evita uma configuração que torna o upload de uma parte de 64 MiB impraticável.
- 2026-12-01 — Fixa a consulta ao S3 antes de assinar URLs de partes (PB-7): o endpoint `POST /videos/:slug/upload/part-urls` chama **`ListParts` com `MaxParts: 1`** sobre o `upload_id` antes de assinar. Um upload expirado ou já consumido responde `NoSuchUpload` ali e recebe a mesma resolução 409 `VIDEO_NOT_IN_UPLOAD` / 410 `UPLOAD_EXPIRED` das revisões IC-5/IC-6. _Rationale:_ `getSignedUrl` assina localmente e nunca produz `NoSuchUpload`; sem a consulta, o cliente receberia URLs válidas na aparência para um upload morto e só descobriria o problema no `PUT` da parte, fora do contrato de erro da API.
- 2026-12-01 — Fixa o throttling das rotas de vídeo (P-2): o `VideosController` sobrescreve o limite global com **`@Throttle` de 120 requisições por 60 s** em **todas** as rotas `/videos` (inclui upload, entrega de TD-10 e status). O guard global de **10 req/60 s** de phase-02-auth **não muda**. _Rationale:_ o upload retomado dispara rajadas de `part-urls` e o acompanhamento de status faz polling; com 10 req/60 s o fluxo normal de um único usuário tomaria 429.
- 2026-12-01 — Fixa o erro de indisponibilidade do storage (P-3): falha de rede ou erro inesperado do S3 — `CreateMultipartUpload` no initiate, `ListParts` com erro diferente de `NoSuchUpload`, `HeadObject` da regra IC-6, erros do `CompleteMultipartUpload` fora de `NoSuchUpload`/`InvalidPart*` — responde **503** com código de domínio **`STORAGE_UNAVAILABLE`**. O estado do vídeo **não muda** e o detalhe do erro vai **só para o log** (nunca no corpo da resposta). _Rationale:_ as revisões AMB-11, IC-5 e IC-6 cobriam só os erros esperados do protocolo; sem esta regra uma queda do MinIO viraria 500 genérico ou, pior, transição de estado indevida.
- 2026-12-01 — Fixa o comportamento da FK do dono (P-7): `videos.channel_id` → `channels` usa **`ON DELETE NO ACTION`**, como as FKs das migrations existentes. _Rationale:_ a revisão AMB-3 fixou a FK mas não a ação de remoção; manter o padrão do repositório evita cascata implícita até a fase que tratar exclusão de canal.
- 2026-12-01 — Torna o complete retomável e ajusta a regra IC-6 para o complete (IC-8), opção (a): quando o complete recebe `NoSuchUpload` no `CompleteMultipartUpload`, relê o vídeo e o encontra **ainda em `draft`** com o **objeto original presente** (`HeadObject` na chave de TD-03), a API **não responde mais 409**. Ela **continua o complete de onde parou**: confere o tamanho (revisão IC-3, usando o `HeadObject` do objeto montado), depois a assinatura (TD-13), depois aplica o **update condicional** (`draft → processing`, ou `draft → failed` com `INVALID_SIZE` / `INVALID_CONTENT` na rejeição) e por fim o `add` do job (revisão IC-4 de TD-01). Isso cobre a retomada após erro de storage: um `CompleteMultipartUpload` que montou o objeto e perdeu a resposta, ou um complete que passou dele e falhou depois com erro de storage no `HeadObject` de tamanho, na leitura da assinatura ou no `DeleteObject` da rejeição. Todos esses erros seguem a regra P-3 (**503** `STORAGE_UNAVAILABLE`, estado **não muda**), e o cliente só repete o complete. Na retomada, o `parts[]` do corpo é ignorado, porque o multipart já foi consumido. O update condicional continua arbitrando a corrida: entre dois completes concorrentes só um aplica a transição, e o perdedor recebe **409** `VIDEO_NOT_IN_UPLOAD`. Objeto ausente continua dando **410** `UPLOAD_EXPIRED`, e vídeo fora de `draft` continua dando **409**. A listagem de partes e as URLs de partes mantêm a regra IC-6 sem mudança. A máquina de estados de TD-11 não muda. _Rationale:_ com a regra IC-6 + P-3, um erro de storage depois de o `uploadId` ser consumido deixava o vídeo preso em `draft`: todo complete seguinte respondia 409, e o reprocess recusa `draft`. O vídeo ficava sem saída e com um objeto órfão de até 10 GiB. Retomar o complete fecha esse beco sem nova transição nem lock, mesmo raciocínio da revisão IC-4 de TD-01 para o enqueue.
- 2026-12-01 — Fixa a ordem da rejeição no complete (nota da iteração 20 do plan-validate): a ordem continua **update condicional `draft → failed`** (com `INVALID_SIZE` / `INVALID_CONTENT`) → **`DeleteObject`** do original → resposta **422**. O update vem primeiro para que um complete concorrente que releia o vídeo (regra IC-6) já o veja `failed` e receba 409 `VIDEO_NOT_IN_UPLOAD`. A regra P-3 (503 `STORAGE_UNAVAILABLE`, estado não muda) vale para falhas de storage **antes** da transição. Se o `DeleteObject` falhar **depois** do update, o vídeo já está `failed`, a resposta continua **422** com o código da rejeição, e a remoção do objeto é **best-effort**, com o erro registrado em log (o objeto fica órfão). Isto substitui, para esse passo, a menção ao "`DeleteObject` da rejeição" na lista de erros cobertos pela revisão IC-8. _Rationale:_ apagar antes do update deixaria uma janela em que o vídeo continua `draft` sem objeto, e um complete concorrente que relesse o vídeo nesse momento responderia 410 em vez de 409. Um objeto órfão de um conteúdo já rejeitado custa menos que quebrar o contrato de corrida.
- 2026-12-01 — Mantém o `parts[]` obrigatório no complete retomado (nota da iteração 20 do plan-validate): na retomada da revisão IC-8 o `parts[]` do corpo é ignorado, mas continua **obrigatório e validado** pelo DTO da requisição (revisão PB-2), como em qualquer complete. O cliente que repete o complete reenvia a mesma lista. _Rationale:_ o cliente não sabe de antemão se o complete vai seguir o caminho normal ou o retomado; um único DTO, sem ramificação condicional na validação, mantém o contrato simples.
- 2026-12-02 — Inclui `EntityTooSmall` no item (3) da revisão AMB-11: quando o S3 rejeitar o `CompleteMultipartUpload` com **`EntityTooSmall`** (parte que não é a última com menos de 5 MiB), a API responde **400** com código de domínio **`INVALID_UPLOAD_PARTS`** e o vídeo **permanece em `draft`**, mesmo tratamento de `InvalidPart` / `InvalidPartOrder`. Na lista da revisão P-3, "erros do `CompleteMultipartUpload` fora de `NoSuchUpload`/`InvalidPart*`" passa a excluir também `EntityTooSmall`, que deixa de cair em **503** `STORAGE_UNAVAILABLE`. _Rationale:_ `EntityTooSmall` é erro do cliente (partes inválidas enviadas), não indisponibilidade do storage; responder 503 induziria o cliente a repetir o mesmo complete indefinidamente, quando a correção é reenviar as partes com o tamanho certo.

---

## TD-03: Bucket and Object Key Layout

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The API (presign upload, delivery), the worker (read original, write derivatives) and the lifecycle and cleanup rules all address the same keys, so the layout is a contract between components. It also drives access policy (private vs public) and cost planning (the "Armazenamento" attention point).

**Options:**

### Option A: Single private bucket, per-video prefix
- One bucket (e.g. `streamtube-media`) with keys `videos/{videoUuid}/original`, `videos/{videoUuid}/playback.mp4` and `videos/{videoUuid}/thumbnail.jpg`. Everything is private and every read goes through presigned GET.
- **Pros:** One bucket to configure (CORS, lifecycle, credentials). Deleting a video is a single prefix delete. The internal UUID in the key means the public slug (TD-08) can change without moving objects. The same layout works on MinIO and S3.
- **Cons:** Lifecycle rules must be prefix-scoped instead of bucket-scoped. Thumbnails need a presigned URL per listing item (a local HMAC computation with no network call, so cheap in practice, but it defeats CDN caching unless URLs are made stable).

### Option B: Two buckets: `uploads` (raw, private) and `media` (processed)
- Originals land in `uploads/{videoUuid}`. The worker writes derivatives to `media/videos/{videoUuid}/…`, and the original may be deleted after processing.
- **Pros:** Clean lifecycle separation (abort incomplete multipart uploads and expire raw files bucket-wide). Lets `media` later get a different policy or CDN than raw uploads. Makes "delete original after processing" an easy cost lever.
- **Cons:** Two buckets × (CORS + policy + env keys). A cross-bucket copy or delete step in the worker. If downloads should serve the *original*, deleting it removes that option.

### Option C: Private bucket for videos plus a public-read bucket for thumbnails
- Videos as in A. Thumbnails go in a bucket with an anonymous-read policy, served by a stable public URL.
- **Pros:** Stable, cacheable thumbnail URLs (good for the listings in later phases and for a CDN). No presign per thumbnail.
- **Cons:** Thumbnails of **draft and unlisted** videos become publicly fetchable by anyone who guesses or knows the key (mitigated only if keys are unguessable). Two buckets with different security postures.

**Recommendation:** **Option A (single private bucket, `videos/{videoUuid}/…`)** — this phase has one consumer flow, and draft and unlisted videos (phase 04) must not leak, so private-by-default with presigned reads is the safe baseline. The per-video prefix keeps deletion and cost accounting trivial. Use the internal UUID, not the public slug, in keys. Add an `AbortIncompleteMultipartUpload` lifecycle rule (see TD-12). Revisit C only if thumbnail presigning shows up as a cost in phase 07 listings.

**Decision:** A (single private bucket; keys `videos/{videoUuid}/original`, `videos/{videoUuid}/playback.mp4`, `videos/{videoUuid}/thumbnail.jpg`)

**Revisions:**
- 2026-12-01 — Persiste as chaves de storage na linha do vídeo em vez de derivá-las do UUID no código: `original_key` (NOT NULL, gravada ao criar o rascunho com `videos/{videoUuid}/original`), `playback_key` e `thumbnail_key` (nullable, gravadas pelo worker no mesmo update condicional da transição para `ready`, com `videos/{videoUuid}/playback.mp4` e `videos/{videoUuid}/thumbnail.jpg`). O layout (bucket privado único, prefixo `videos/{videoUuid}/`) e a Option A não mudam. API (presign, `HeadObject`, entrega de TD-10) e worker (leitura do original, TD-07) passam a ler a chave da coluna. _Rationale:_ o registro do vídeo passa a dizer onde estão o arquivo e o thumbnail sem depender de convenção espalhada no código. `playback_key`/`thumbnail_key` nulos até `ready` também deixam explícito que os derivados ainda não existem.

---

## TD-04: Storage Endpoint Resolution for Presigned URLs (Docker vs Browser)

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)"

**Context:** The project rule is that containers reach each other by **compose service name** (`http://minio:9000`). Presigned URLs, however, are opened by the **browser**, which cannot resolve `minio`. SigV4 signs the `Host` header, so a URL signed for `minio:9000` **cannot be rewritten** to `localhost:9000` afterwards: the signature breaks. This decides the canonical set of S3 env keys, which is shared by `env.validation.ts`, `.env.example`, `compose.yaml` and the S3 client factory.

**Options:**

### Option A: Two endpoints, two clients (`S3_ENDPOINT` internal + `S3_PUBLIC_ENDPOINT` for presigning)
- Server-side operations (`CreateMultipartUpload`, `ListParts`, `CompleteMultipartUpload`, `HeadObject`, worker reads and writes) use a client pointed at `http://minio:9000`. Presigning uses a second client configured with `http://localhost:9000` in dev or the S3 or CDN host in prod. Presigning is pure local computation, so the second client never needs to reach that host.
- **Pros:** Respects the service-name rule for container-to-container traffic while producing browser-valid URLs. In prod both values simply point at S3. An explicit, testable env contract.
- **Cons:** Two client instances and one more env key. Developers must understand why both exist (one comment in the config).

### Option B: Single endpoint reachable by both (e.g. `host.docker.internal:9000`, or a hosts-file entry for `minio`)
- Everything uses one hostname that resolves both inside containers and on the host machine.
- **Pros:** One client, one key.
- **Cons:** Platform-dependent (`host.docker.internal` needs `extra_hosts` on Linux, and editing the hosts file is a manual developer step). Container traffic leaves the compose network and loops through the host. Bends the project's Docker networking rule.

### Option C: Reverse-proxy storage behind the API origin (e.g. a `/storage` path on a gateway)
- A proxy (nginx or Traefik) exposes MinIO under the same origin as the API, and presigning targets that public origin.
- **Pros:** Same origin, so no CORS. Mirrors a production CDN-in-front setup.
- **Cons:** A new infra component just for dev parity. The proxy must preserve the `Host` header and the path exactly for signatures to validate. More moving parts than the problem warrants in this phase.

**Recommendation:** **Option A (internal + public endpoint)** — it is the only option that keeps the project's Docker networking rule intact and still yields browser-valid signatures, at the cost of one extra env key. Canonical keys: `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE` (`true` for MinIO). Library: `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (production is S3, so the AWS SDK v3 is the natural client. The MinIO JS SDK would be a dev-only detour).

**Decision:** A (internal `S3_ENDPOINT` = Compose service name + `S3_PUBLIC_ENDPOINT` for client-facing presigned URLs)

**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**

- 2026-12-01 — Fixa qual endpoint assina cada URL pré-assinada (AMB-8): **dois presigners**. (1) Um configurado com `S3_PUBLIC_ENDPOINT`, usado **só** para URLs entregues a clientes — partes do upload (TD-02), streaming e download (TD-10). (2) Um configurado com `S3_ENDPOINT` (nome do serviço no Compose, ex.: `http://minio:9000`), usado pelo worker para gerar as URLs internas que o ffprobe/ffmpeg leem (TD-07). Nenhuma URL interna é entregue a cliente e nenhuma URL pública é consumida por processo dentro do Compose. _Rationale:_ ffmpeg dentro do container não alcança o endpoint público (ex.: `http://localhost:9000` em dev) e não consegue aplicar o truque de preservar o `Host` usado nos testes (TD-14); um presigner interno respeita a regra de rede Docker do projeto sem colapsar o split.
- 2026-12-01 — Fixa o bucket do ambiente local (PB-8): **`S3_BUCKET=streamtube-videos`** no dev (`.env`/`.env.example` e o serviço `storage-init` da revisão de TD-05). Produção define o próprio valor. _Rationale:_ o plan-build não tinha valor fixado para a chave no ambiente local.
- 2026-12-01 — Fixa a validade da URL pré-assinada **interna** usada pelo ffprobe/ffmpeg (PB-12; detalhes na revisão PB-12 de TD-07): **21600 s (6 h)** por padrão, configurável por **`WORKER_INPUT_URL_TTL_SECONDS`** (Joi: inteiro positivo, máximo `604800`), aplicada só ao presigner interno da revisão AMB-8. _Rationale:_ a URL interna nunca sai do Compose, então uma validade longa não aumenta a janela de vazamento como nas URLs de cliente.
- 2026-12-01 — Aplica o erro de indisponibilidade do storage (P-3; regra na revisão P-3 de TD-02) aos dois clientes/presigners desta TD: erro de rede ou inesperado do endpoint interno (`S3_ENDPOINT`) nas chamadas da API → **503** `STORAGE_UNAVAILABLE`, estado do vídeo inalterado, detalhe só no log. _Rationale:_ a separação interno/público não muda a semântica de falha; o código de domínio é único para qualquer indisponibilidade do storage.

---

## TD-05: Local MinIO Image Source
<!-- status: superseded-by: minio-local-image-chainguard/TD-01 -->

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage choice (MinIO locally) is fixed, but **in October 2025 MinIO stopped publishing free Community Edition binaries and Docker images**. The community edition is now distributed as source only, `docker pull minio/minio` no longer tracks new releases, and the `quay.io/minio/minio` mirror is frozen around the September 2025 release with sporadic undocumented hotfix tags. `compose.yaml` must still pin *some* image, and the choice affects security patching and reproducibility for every developer.

**Options:**

### Option A: Pin the last official image by digest (`quay.io/minio/minio:RELEASE.2025-09-…`)
- Use the last community release published by MinIO itself, pinned to an exact tag or digest.
- **Pros:** An official upstream artifact with no third-party trust. Zero build step. Fine for a dev-only container that never faces the internet.
- **Cons:** Frozen: no future CVE fixes. Must be revisited if a vulnerability matters for any shared or HML environment.

### Option B: Chainguard community rebuild (`cgr.dev/chainguard/minio`)
- Chainguard rebuilds MinIO from source and publishes a free, regularly patched image.
- **Pros:** Keeps receiving security rebuilds. Minimal, distroless-style image.
- **Cons:** A third-party supply chain (trust Chainguard). Image layout and defaults may differ from upstream docs (entrypoint, user, no shell). The free-tier policy (e.g. `latest`-only tags) can change.

### Option C: Build from source in-repo (MinIO's Dockerfile, `build:` in compose)
- Compose builds the MinIO image from a pinned upstream commit.
- **Pros:** Full control and provenance, and the approach MinIO itself now suggests.
- **Cons:** A Go toolchain build on every fresh setup (slow first `docker compose up`). Maintenance burden on the team. Overkill for a dev dependency.

**Recommendation:** **Option A (last official image, pinned)** — MinIO here is a **dev-only stand-in for S3** (production uses S3 itself), never internet-exposed, so a frozen but official image is the lowest-risk, zero-maintenance choice. Note in `compose.yaml` why it is pinned. Switch to B if MinIO is ever used in a shared or HML environment that needs patches.

**Decision:** A (last official MinIO image, pinned, with a `compose.yaml` comment explaining the pin)

**Revisions:**

- 2026-12-01 — Define quem cria o bucket `S3_BUCKET` no ambiente local: um serviço one-shot **`storage-init`** no `compose.yaml`, com a imagem oficial `amazon/aws-cli`, roda `aws s3api create-bucket` contra o MinIO (`--endpoint-url` = nome do serviço no Compose) depois que o MinIO fica `service_healthy`. Ele é idempotente: o erro `BucketAlreadyOwnedByYou` conta como sucesso. `nestjs-api` e o worker dependem dele com `condition: service_completed_successfully`. A aplicação **nunca** cria buckets: em produção o bucket é provisionado pela infraestrutura, assim como a regra de lifecycle (revisão de TD-12). Os testes continuam criando o próprio bucket de teste, como TD-14 já define. _Rationale:_ o plan-build deixou em aberto quem cria o bucket. Criar no boot exigiria permissão de administração na credencial da API e um caminho de código que nunca roda em produção, e o init no Compose mantém o setup local fora da aplicação.
- 2026-12-01 — Fixa as imagens do ambiente local (PB-8): o MinIO usa a **última release oficial de 2025-09**, fixada pela **tag de release específica** (`RELEASE.2025-09-…`), e o `storage-init` usa uma **tag 2.x específica** de `amazon/aws-cli`; nunca `latest`. As duas tags são conferidas com `docker pull` no smoke do Compose durante a implementação. _Rationale:_ o plan-build não tinha as tags exatas; `latest` quebraria a reprodutibilidade, e o MinIO não publica mais releases oficiais depois de 2025-09.

---

## TD-06: Video Worker Runtime Topology

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The architecture defines "Video Worker (FFmpeg)" as a separate container. It needs the ffmpeg/ffprobe binaries, access to storage and the DB (the diagram says "Worker → DB: Updates"), and it must not compete with the API for CPU. The `nestjs-project` dev image (`node:25.6.0-slim`) has no ffmpeg today.

**Options:**

### Option A: Same codebase, second entrypoint, separate compose service
- `src/worker.ts` bootstraps a Nest **application context** (`NestFactory.createApplicationContext(WorkerModule)`, no HTTP server) that imports the shared video entity and service plus the queue processor. Compose adds a `video-worker` service built from a worker Dockerfile that adds ffmpeg, runs `node dist/worker`, and shares the source volume in dev.
- **Pros:** Reuses TypeORM entities, config namespaces and env validation (single source of truth for the `Video` entity and status enum). Scales independently (`deploy.replicas`). CPU isolation from the API. One `package.json`, one test setup.
- **Cons:** The API image and worker image diverge (ffmpeg only in the worker), so two Dockerfiles. The module graph must keep HTTP-only modules (controllers, throttler, Swagger) out of the worker module.

### Option B: Separate subproject (e.g. `video-worker/`) with its own package
- An independent Node project that consumes the queue and talks to the DB and S3 itself.
- **Pros:** The strongest isolation, an independent deploy cadence, and the freedom to use another language or runtime later.
- **Cons:** Duplicates the `Video` entity, the status enum and the config/env schema, with drift risk across two codebases. A new subproject means new lint, test and tsconfig setup (a repo-wide cost). Premature for one job type.

### Option C: In-process processor inside the API (optionally a BullMQ sandboxed processor)
- The `@Processor` lives in the API process. Sandboxed processors fork a child process per job.
- **Pros:** No new container, the least wiring.
- **Cons:** FFmpeg CPU spikes land on the API host, which violates "sem impacto na performance". The API image needs ffmpeg. Sandboxed processors lose Nest DI (per the Nest docs), and the API cannot be scaled separately from processing. Contradicts the architecture diagram.

**Recommendation:** **Option A (same codebase, separate entrypoint and container)** — it honours the diagram's separate worker container and the CPU isolation requirement, while keeping the `Video` entity and status enum in one place, which the API and worker must agree on byte-for-byte. Depends on TD-01 (with BullMQ the worker module registers the `@Processor`. With pg-boss it calls `boss.work()`).

**Decision:** A (same codebase, separate entrypoint and own Compose container with ffmpeg installed)

**Revisions:**

- 2026-12-01 — Adia os Dockerfiles de produção (PB-11): as imagens de produção da API (sem ffmpeg) e do worker (com ffmpeg) ficam **fora do escopo desta fase** e viram tarefa separada de backlog. Nesta fase o worker no Compose usa a **imagem do `Dockerfile.dev`** (que ganha ffmpeg, TD-14) com o comando do entrypoint do worker. _Rationale:_ o repositório só tem `Dockerfile.dev` e nenhum TD fixava a criação das imagens de produção nesta fase; reaproveitar a imagem de dev entrega a topologia de dois containers sem abrir um escopo de build de produção.

---

## TD-07: FFmpeg Integration and Input Access

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** Two separate questions shape the worker's performance and dependency profile. (1) **How Node invokes FFmpeg**: `fluent-ffmpeg`, the historical default, is now **deprecated on npm and unmaintained**. (2) **How FFmpeg reads a 10GB input**: downloading the whole object to local disk first, or reading it remotely.

**Options:**

### Option A: Direct `child_process.execFile` of ffprobe/ffmpeg, input via presigned GET URL
- `ffprobe -v error -print_format json -show_format -show_streams <presignedUrl>` gives duration, codecs, resolution, bitrate and container. The thumbnail comes from `ffmpeg -ss <t> -i <presignedUrl> -frames:v 1 -vf scale=… thumbnail.jpg` (input seeking means HTTP range requests, so only a few MB are read). Output is parsed and validated with a small typed mapper.
- **Pros:** No wrapper dependency. The arguments are explicit, so they are auditable and testable. `execFile` with an args array (no shell) avoids injection. **No 10GB download** for probe and thumbnail, because ffprobe and ffmpeg read only the bytes they need.
- **Cons:** Some boilerplate (spawn, timeout, stderr capture, JSON typing). Remote reads depend on network stability between worker and storage (retries are handled by the job retry, see TD-12). Steps that read the *whole* stream (a remux or transcode, per TD-09) still stream all the bytes, though without local disk.

### Option B: Direct `execFile`, input downloaded to a local temp file first
- The worker streams the object to `/tmp` (or a volume), then runs ffprobe/ffmpeg on the local path.
- **Pros:** Deterministic local I/O with no mid-process network failures. Simplest mental model.
- **Cons:** Needs up to 10GB of scratch disk per concurrent job, plus the full download time even for a 2-second thumbnail. Temp-file cleanup becomes a failure mode of its own.

### Option C: A maintained wrapper library (e.g. a fluent-ffmpeg successor) over the system binary
- A typed builder API on top of the installed ffmpeg.
- **Pros:** A more ergonomic API for complex filter graphs.
- **Cons:** The ecosystem is in flux after fluent-ffmpeg's deprecation. The successors are young, low-adoption packages. Adds a dependency to wrap roughly three invocations that this phase needs.

**Recommendation:** **Option A (`execFile` + presigned-URL input)** — this phase runs three well-known FFmpeg invocations (probe, thumbnail, and possibly a remux or transcode). A wrapper adds risk without real leverage, and range-based remote input avoids paying a 10GB download to read metadata and one frame. Install ffmpeg from the distro package in the worker Dockerfile (TD-06).

**Decision:** A (`execFile` of ffprobe/ffmpeg with presigned-URL input)

**Revisions:**

- 2026-12-01 — Fixa o endpoint da URL de entrada do ffprobe/ffmpeg (AMB-8): o worker gera a URL pré-assinada de leitura do objeto com o presigner **interno**, configurado com `S3_ENDPOINT` (nome do serviço no Compose), nunca com o presigner público de TD-04. A entrada continua sendo uma URL HTTP com suporte a `Range` (sem `pipe:0`), preservando o probe e a extração de frame sem baixar o arquivo inteiro. _Rationale:_ a URL assinada para `S3_PUBLIC_ENDPOINT` não é alcançável de dentro do container do worker; o stream via stdin perderia o seek por range que justifica esta opção.
- 2026-12-01 — Fixa o frame e o formato do thumbnail: o frame é extraído em **10% da duração** (`-ss` antes de `-i`, seek por range); se a duração for **menor que 1 s**, usa o **primeiro frame**. Saída **JPEG** com **largura máxima de 1280 px**, mantendo a proporção (sem upscale de vídeos mais estreitos). _Rationale:_ o primeiro frame costuma ser preto ou um fade-in; 10% é um ponto representativo e barato de buscar, e 1280 px cobre a exibição sem gerar thumbnails pesados.
- 2026-12-01 — Ajusta a imagem do worker nesta fase (PB-11; detalhes na revisão PB-11 de TD-06): o ffmpeg/ffprobe vem do `Dockerfile.dev`, que o worker no Compose usa com o comando do seu entrypoint. A imagem de produção do worker (ffmpeg do pacote da distro) fica para tarefa separada. _Rationale:_ sem Dockerfile de produção nesta fase, a imagem de dev é a única com ffmpeg.
- 2026-12-01 — Fixa a validade da URL pré-assinada interna de entrada (PB-12): **21600 s (6 h)** por padrão, configurável por **`WORKER_INPUT_URL_TTL_SECONDS`** (Joi: inteiro positivo, máximo `604800`), gerada pelo presigner interno (revisão AMB-8). Se ela expirar no meio de um transcode (o S3 valida a expiração em cada requisição `Range` do ffmpeg), a falha é **transitória** e o job entra no retry de TD-12, que gera uma URL nova na próxima tentativa. _Rationale:_ o transcode de um arquivo de até 10 GiB pode durar horas e faz várias requisições `Range`; 6 h cobre o caso comum, e o retry cobre o resto sem marcar como permanente um vídeo válido.
- 2026-12-01 — Fixa a seleção de streams (P-5): com vários streams, os metadados vêm do **primeiro stream de vídeo que não seja capa** (`disposition.attached_pic = 0`) e do **primeiro stream de áudio**; o ffmpeg mapeia **`-map 0:v:0 -map 0:a:0?`** (o mesmo par) tanto no remux/transcode (TD-09) quanto no thumbnail. _Rationale:_ arquivos com capa embutida (MP4/MKV com `attached_pic`) ou várias faixas fariam o ffprobe e o ffmpeg escolherem streams diferentes; fixar o par mantém metadados e saída coerentes. O `?` deixa o áudio opcional (vídeo sem áudio).
- 2026-12-01 — Ajusta o mapeamento da revisão P-5 (IC-9), opção (b): o worker escolhe no JSON do ffprobe o **`index` absoluto** do stream de vídeo (o primeiro com `disposition.attached_pic = 0`) e do primeiro stream de áudio. O ffmpeg mapeia **por esses índices**: **`-map 0:{idxVideo}`** e, **só se houver áudio**, **`-map 0:{idxAudio}`**. Isso vale para o remux/transcode (TD-09) e para o thumbnail, que usa só `-map 0:{idxVideo}`. O especificador `-map 0:v:0 -map 0:a:0?` deixa de ser usado. _Rationale:_ no ffmpeg, `v` casa com todo stream de vídeo, capas (`attached_pic`) incluídas. Por isso `0:v:0` podia pegar a capa enquanto os metadados e a decisão remux × transcode vinham da faixa real. Mapear pelo índice que o ffprobe escolheu faz os dois usarem a mesma fonte de verdade.

---

## TD-08: Unique Public Video Identifier (URL Slug)

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Per the attention point, each video needs a **short** URL that never conflicts with another. The identifier is a contract: it appears in API routes (`GET /videos/:slug`), in frontend routes (`/watch/:slug`, built later), and in shared links. It must also not leak information (sequential IDs reveal volume and let anyone enumerate unlisted videos, which matters for phase 04).

**Options:**

### Option A: Random base62 / base64url short ID (≈11 chars), DB unique constraint + retry on collision
- Generated with `crypto.randomBytes` (e.g. 8 bytes → 11 base64url chars, 64 bits of entropy, the YouTube approach). Stored as `slug varchar unique`, separate from the UUID primary key. On a unique violation, regenerate (practically never happens).
- **Pros:** Short, URL-safe and **non-enumerable**, so it protects unlisted videos. The uniqueness guarantee comes from the DB constraint, not probability. Decoupled from the UUID PK and from storage keys.
- **Cons:** One more indexed column. Needs a tiny retry loop on insert. Avoid `nanoid` v5 in this CommonJS project (it is ESM-only); `node:crypto` covers it.

### Option B: Use the existing UUID primary key in the URL
- `/watch/3f2b…-…` (36 chars).
- **Pros:** Zero extra code or columns. Unique and non-enumerable.
- **Cons:** Not short, which fails the "URL curta" attention point. Exposes the internal PK publicly (it couples public URLs to DB identity forever).

### Option C: Sqids/Hashids encoding of a sequential `bigint` sequence
- A sequence value encoded into a short alphabet string.
- **Pros:** Very short and deterministic, with no collisions by construction.
- **Cons:** **Reversible obfuscation, not secrecy**: with the alphabet or a few samples the sequence can be decoded and unlisted videos enumerated. It also adds a sequence column alongside the UUID PK.

**Recommendation:** **Option A (random 11-char base64url slug, unique-constrained)** — it is the only option that is short, conflict-free by DB guarantee, *and* non-enumerable. The last property matters as soon as phase 04 introduces unlisted videos. Generate it when the draft row is created (TD-02) so the URL exists from the start of the upload.

**Decision:** A (random 11-char base64url slug, DB unique constraint, regenerate and retry on collision)

---

## TD-09: Playback Format for Streaming

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo)

**Context:** "Streaming without a full download" requires a format the browser can play progressively. Raw uploads can be anything: an MP4 with the `moov` atom at the end (which forces a near-full download before playback), MKV, MOV, HEVC or VP9. The format choice decides the worker's CPU cost and the frontend player (a native `<video>` element vs `hls.js`), hence Cross-layer.

**Options:**

### Option A: Serve the original file as-is via HTTP range requests
- No transformation. The browser `<video>` element issues range requests against storage.
- **Pros:** Zero processing cost, so this phase's worker only probes and makes the thumbnail.
- **Cons:** Breaks on non-faststart MP4 (the browser must fetch the tail first, and on 10GB that is effectively a download) and on codecs or containers browsers do not play (MKV, HEVC in Chrome/Firefox). Playback quality depends on the uploader.

### Option B: Single normalized progressive MP4 (H.264/AAC, `+faststart`), remux-first
- The worker produces `playback.mp4`. If the input is already H.264/AAC, it runs a **remux** (`-c copy -movflags +faststart`, I/O-bound and fast). Otherwise it **transcodes** to H.264/AAC at the source resolution (capped, e.g. 1080p). Playback uses native `<video>` with range requests.
- **Pros:** Plays everywhere with a native `<video>` element and no player library. Seeking works immediately thanks to faststart. Most phone and camera uploads take the cheap remux path. One file to store and deliver.
- **Cons:** Transcoding 10GB of non-H.264 input is CPU-heavy (many minutes). It roughly doubles storage per video unless the original is dropped. No adaptive bitrate (one quality for everyone).

### Option C: HLS adaptive bitrate (multiple renditions + segments)
- The worker transcodes to several renditions (e.g. 360p/720p/1080p) and segments them into an `.m3u8` + `.ts`/`.m4s` set. The frontend uses `hls.js` (native on Safari).
- **Pros:** The best UX: adaptive quality and fast start on poor networks. The industry standard for a "YouTube-like" product.
- **Cons:** The heaviest processing by far (N transcodes per video). Many objects per video, which complicates presigned access (every segment needs a signature, or a signed cookie / CDN setup). Needs a player library on the frontend. Well beyond the literal phase capability ("extração de duração e metadados").

**Recommendation:** **Option B (single normalized MP4, remux-first)** — this is the smallest step that *reliably* meets "streaming without full download" for arbitrary uploads. Option A silently fails on common inputs, and Option C's multi-rendition pipeline is a scope jump this phase does not need. To keep the door open for HLS later without a contract break, expose playback through an API endpoint that returns a playback URL (TD-10) instead of hard-coding object URLs in the frontend.

**Decision:** B (single normalized MP4, H.264/AAC with `+faststart`; remux when compatible, transcode otherwise)

**Revisions:**

- 2026-12-01 — Fixa os parâmetros do transcode: quando o remux não basta (codec de vídeo ≠ H.264 ou de áudio ≠ AAC), o worker transcodifica com vídeo **H.264 via `libx264` (`-preset veryfast -crf 23`)** e áudio **AAC 128 kbps**, sempre com **`-movflags +faststart`**. Vídeo sem faixa de áudio continua sem áudio. _Rationale:_ `veryfast`/CRF 23 equilibra tempo de CPU e qualidade para um único rendition; fixar os valores torna o pipeline determinístico e testável com fixtures.
- 2026-12-01 — Aplica a seleção de streams (P-5; regra na revisão P-5 de TD-07) ao remux/transcode: a saída `playback.mp4` contém só o par mapeado por **`-map 0:v:0 -map 0:a:0?`** — o mesmo vídeo (não capa) e áudio usados para os metadados e para a decisão remux × transcode. _Rationale:_ a decisão de remux depende dos codecs do stream escolhido; mapear outro stream invalidaria essa decisão.
- 2026-12-01 — Ajusta o mapeamento da saída `playback.mp4` (IC-9; regra na revisão IC-9 de TD-07): o remux/transcode mapeia pelos **índices absolutos** escolhidos no ffprobe, com **`-map 0:{idxVideo}`** e, se houver áudio, **`-map 0:{idxAudio}`**. Isso substitui o `-map 0:v:0 -map 0:a:0?` da revisão P-5. _Rationale:_ `0:v:0` pode casar com uma capa (`attached_pic`) que vem antes da faixa real. Com isso a saída deixaria de ser o stream cujos codecs decidiram entre remux e transcode.

---

## TD-10: Delivery Mechanism for Streaming and Download

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** The architecture has the frontend stream **directly from object storage**, while access rules (draft vs ready now, public/unlisted in phase 04) are enforced by the API. Download must deliver the file as an attachment with a sensible filename. The mechanism defines the API response the frontend player and download button consume.

**Options:**

### Option A: API issues short-lived presigned GET URLs (download via `ResponseContentDisposition`)
- `GET /videos/:slug/playback` checks status and access, then returns `{ url, expiresAt }` for `playback.mp4`. `GET /videos/:slug/download` returns (or 302-redirects to) a presigned URL with `ResponseContentDisposition: attachment; filename="<title>.mp4"`. Bytes flow storage → browser. Range requests work natively.
- **Pros:** Access control stays in the API while bandwidth stays on storage (matches the diagram's "Frontend → Storage: Streams"). Download needs no extra copy, because S3 overrides the header per request. Works the same on MinIO and S3, and a CDN can be added later (CloudFront signed URLs) without changing the contract.
- **Cons:** URL **expiry vs playback length**: S3 validates the signature on *every* range request, so a URL that expires mid-playback breaks seeking. Mitigate with a TTL above the maximum duration (e.g. 6h) or let the player re-fetch the URL on 403. Presigned URLs are shareable while valid.

### Option B: API proxies the bytes (Range-aware streaming endpoint)
- `GET /videos/:slug/stream` forwards `Range` to S3 `GetObject` and pipes the response.
- **Pros:** Per-request authorization, no expiring URLs, and stable URLs.
- **Cons:** **All video bandwidth goes through Nest**: streaming dozens of concurrent viewers saturates the API, the exact "impacto na performance" the plan warns against. Contradicts the architecture diagram.

### Option C: Public-read bucket/prefix for ready videos, stable direct URLs
- Once processed, `playback.mp4` is publicly readable, and the API returns its permanent URL.
- **Pros:** The simplest delivery, with maximally cacheable and CDN-friendly URLs.
- **Cons:** No access control: drafts, failed videos and (later) unlisted videos are reachable by anyone who obtains the key. Toggling visibility means changing object ACLs or moving objects. Conflicts with TD-03's private-by-default layout.

**Recommendation:** **Option A (presigned GET for both, `Content-Disposition` override for download)** — the API keeps authority over *who* may watch while storage carries the bytes, exactly as the diagram draws it. Set the playback TTL above the maximum supported duration and document the "re-request on 403" rule for the frontend player. Download serves `playback.mp4` (the playable normalized file) unless you decide to keep and serve the original (ties to TD-03/TD-12 retention).

**Decision:** A (short-lived presigned GET URLs issued by the API; download uses the same mechanism with `Content-Disposition: attachment`; the delivered file is `playback.mp4`)

**Libraries:** @aws-sdk/s3-request-presigner

**Revisions:**

- 2026-12-01 — Fixa a matriz de acesso desta fase (AMB-2): somente o dono do canal (usuário autenticado) obtém as URLs de streaming e de download, e só quando `processing_status = ready`. Vídeo de outro canal ou inexistente → 404 (não revela existência). Vídeo do dono que não está `ready` → 409 com código de domínio `VIDEO_NOT_READY` (envelope de phase-02-auth/TD-07). Acesso anônimo/público depende de publicação e visibilidade (fases 04 e 05) e fica fora desta fase. "Streaming funcionando" é comprovado por teste de API/E2E: requisição com header `Range` na URL pré-assinada retorna `206 Partial Content`. _Rationale:_ a fase 03 não tem conceito de publicação; liberar acesso anônimo agora vazaria rascunhos.
- 2026-12-01 — Fixa validade e arquivo das URLs de entrega (pontos não bloqueantes da validação, iteração 9): (1) as URLs pré-assinadas de streaming e de download valem **1 hora** por padrão, configurável por variável de ambiente. O S3 valida a expiração só no início de cada requisição, então um download longo já iniciado não é interrompido. Se o player ou o cliente receber 403 por expiração (inclusive numa requisição `Range` de seek feita depois do prazo), ele pede uma nova URL à API. (2) O download entrega o `playback.mp4` normalizado com `ResponseContentDisposition: attachment; filename="{slug}.mp4"` (slug do TD-08, não o título). O arquivo original não é servido nesta fase. _Rationale:_ 1 h limita a janela de compartilhamento de uma URL vazada, e a regra "re-request on 403" já prevista na Recommendation cobre a reprodução longa. O slug é ASCII seguro para o header, e o `playback.mp4` é o único arquivo garantidamente reproduzível.
- 2026-12-01 — Nomeia a variável de ambiente da validade das URLs de entrega (item (1) da revisão anterior): **`DELIVERY_URL_TTL_SECONDS`**, inteiro positivo em segundos, padrão **`3600`**, validada no schema Joi do `ConfigModule` como as demais chaves (phase-01-configuracao-base). O mesmo valor vale para as URLs de streaming e de download e é passado como `expiresIn` ao `getSignedUrl`. _Rationale:_ a revisão anterior fixou só "configurável por env, padrão 3600". Sem um nome, o plan-build não conseguia amarrar a chave ao config, ao `.env.example` e aos testes.
- 2026-12-01 — Fixa rotas, formato e erro de "não encontrado" da entrega (PB-1, PB-2, PB-3): `GET /videos/:slug/playback` e `GET /videos/:slug/download` (slug de TD-08, nunca o UUID) respondem `200` `{ url, expiresAt }`, com `expiresAt` calculado a partir de `DELIVERY_URL_TTL_SECONDS`. O 404 da matriz de acesso (revisão AMB-2: vídeo inexistente ou de outro canal) usa o código de domínio **`VIDEO_NOT_FOUND`** (envelope de phase-02-auth/TD-07), o mesmo em todas as rotas de vídeo (TD-02, TD-11, TD-12). _Rationale:_ as revisões anteriores fixavam só o status 404 e o mecanismo da URL; um código único para inexistente e de outro canal não revela a existência de vídeos alheios.
- 2026-12-01 — Aplica o throttling das rotas de vídeo (P-2; regra na revisão P-2 de TD-02): `GET /videos/:slug/playback` e `GET /videos/:slug/download` ficam sob o **`@Throttle` de 120 req/60 s** do `VideosController`; o guard global de phase-02-auth não muda. _Rationale:_ a entrega está no mesmo controller e o player pode pedir nova URL ao expirar; o limite de 10 req/60 s seria apertado demais.

---

## TD-11: Video Status Model

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The requested lifecycle is draft → processing → ready/error. But "rascunho" (draft) also appears in **phase 04** as the *publication* state ("Fluxo de rascunho → publicação", public/unlisted). If one field encodes both "is the file usable?" and "has the owner published it?", phase 04 has to rewrite this phase's enum and its consumers. The status is read by the API (delivery gating), the worker (transitions) and the future frontend (badges, polling), so it is a contract.

**Options:**

### Option A: Single linear status enum
- `status ∈ { draft, uploading, processing, ready, failed }`, and phase 04 later adds `published`.
- **Pros:** One column, and the simplest possible queries and UI mapping.
- **Cons:** Mixes two independent axes. A published video cannot be re-processed without losing "published". "draft but ready" and "draft but processing" become ambiguous. Phase 04 must migrate the enum and every switch over it.

### Option B: Two orthogonal fields: `processing_status` (this phase) + `publication`/`visibility` (phase 04)
- This phase introduces `processing_status ∈ { awaiting_upload, uploaded, processing, ready, failed }` plus `processing_error` (text) and the metadata columns (duration, width, height, codecs, size). The video row is created with `awaiting_upload`, and is implicitly a "draft" by virtue of not being published. Phase 04 adds publication/visibility as a separate column and never touches this enum.
- **Pros:** Each axis has one owner and one set of transitions (phase 03 owns processing, phase 04 owns publication), which matches the Single Responsibility principle in CLAUDE.md. Delivery gating is clear (`processing_status = ready`). No later migration of this enum.
- **Cons:** Two fields to reason about. The UI must combine them (e.g. "Draft · Processing"). Requires agreeing now that phase 04 adds its own column.

### Option C: Status column + append-only `video_status_events` history table
- Option A or B plus an event table recording every transition with timestamp and reason.
- **Pros:** Full audit trail (time spent processing, failure history across retries).
- **Cons:** Extra table and writes for information this phase does not consume. BullMQ (if chosen) already keeps per-attempt failure reasons.

**Recommendation:** **Option B (orthogonal `processing_status`, publication left to phase 04)** — "rascunho" in the plan is a *publication* concept, while processing/ready/error is a *file* concept. Separating them now costs one extra column and prevents phase 04 from rewriting this phase's contract. Transitions: `awaiting_upload` (row created at initiate, TD-02) → `uploaded` (complete called, job enqueued) → `processing` (worker picks up) → `ready` | `failed` (see TD-12).

**Decision:** B (orthogonal `processing_status`; publication/visibility lives in its own column in phase 04)

**Revisions:**

- 2026-12-01 — Ajusta os valores do enum (mesma Option B): `processing_status ∈ { draft, processing, ready, failed }`. `draft` = vídeo pré-cadastrado no initiate, upload em andamento → `processing` = upload concluído e validado, job enfileirado ou em execução no worker → `ready` | `failed`. Não há estados `awaiting_upload` nem `uploaded` separados (substitui as transições sugeridas na Recommendation). _Rationale:_ o escopo da fase pede o ciclo rascunho → processando → pronto/erro refletido no banco; a fase 04 adiciona visibilidade/publicação em outra coluna, sem tocar neste enum.
- 2026-12-01 — Enumera os metadados persistidos pelo worker (AMB-4), em colunas (sem blob JSON bruto): `duration_seconds` (decimal), `width`, `height`, `video_codec`, `audio_codec` (nullable), `container_format`, `bit_rate` (nullable) e `size_bytes` do arquivo enviado. _Rationale:_ sem a lista fechada, as colunas da entidade, o contrato de saída do worker e os testes de integração não podem ser especificados.
- 2026-12-01 — Fixa a máquina de estados completa de `processing_status` (IC-2). Transições permitidas: (1) `draft → processing` — upload concluído e assinatura do container válida no complete; job enfileirado. (2) `draft → failed` — rejeição no complete por TD-13 (assinatura não bate): objeto apagado, nenhum job enfileirado. (3) `processing → ready` — worker concluiu. (4) `processing → failed` — erro permanente do ffprobe (TD-13) ou tentativas transitórias esgotadas (TD-12). (5) `failed → processing` — **somente** via endpoint de reprocessamento de TD-12 e **somente** quando `processing_error_code = PROCESSING_ERROR` (falha transitória). Falhas por conteúdo não são reprocessáveis: o endpoint responde 409 com código de domínio `VIDEO_NOT_REPROCESSABLE` (envelope de phase-02-auth/TD-07). Qualquer outra transição é inválida. _Rationale:_ a lista `draft → processing → ready | failed` omitia a rejeição no complete (TD-13) e o reprocessamento (TD-12); sem a máquina fechada, o guard de transição e o endpoint de reprocess não podem ser especificados.
- 2026-12-01 — Adiciona a coluna `processing_error_code` (AMB-7): `varchar`, nullable, preenchida **apenas** quando `processing_status = failed` (e limpa ao voltar para `processing`). Conjunto fechado: `INVALID_CONTENT` (assinatura do container não bate no complete — permanente), `UNSUPPORTED_FORMAT` (container fora da allowlist segundo o ffprobe — permanente), `NO_VIDEO_STREAM` (sem stream de vídeo ou duração ≤ 0 — permanente) e `PROCESSING_ERROR` (falha transitória com tentativas esgotadas — o **único** reprocessável). Detalhes técnicos do erro vão só para o log do worker, nunca para a API. _Rationale:_ sem o código persistido, a entidade não fecha, o guard de reprocessamento não decide elegibilidade e o dono não sabe por que o vídeo falhou.
- 2026-12-01 — Adiciona `INVALID_SIZE` ao conjunto fechado de `processing_error_code` e amplia a transição (2) da máquina de estados (IC-3). Conjunto passa a ser: `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT`, `NO_VIDEO_STREAM` (permanentes) e `PROCESSING_ERROR` (o único reprocessável). `INVALID_SIZE` = no complete, o `HeadObject` do objeto montado mostra tamanho real > 10 GiB ou diferente do `sizeBytes` declarado no initiate (TD-02). Transição (2) passa a ser: `draft → failed` — rejeição no complete por `INVALID_CONTENT` (assinatura não bate, TD-13) **ou** `INVALID_SIZE` (tamanho, TD-02); em ambos os casos o objeto é apagado, nenhum job é enfileirado e a resposta é 422 com o código de domínio correspondente. `INVALID_SIZE` não é reprocessável (reprocess → 409 `VIDEO_NOT_REPROCESSABLE`). `size_bytes` guarda o tamanho real lido no `HeadObject`. As demais transições ficam inalteradas. _Rationale:_ a rejeição por tamanho no complete, já prevista em TD-02/TD-13, não tinha transição legal nem código no conjunto fechado.
- 2026-12-01 — Define a superfície de leitura do status para o dono (AMB-9): a fase 03 entrega um endpoint mínimo, autenticado e **só para o dono**, `GET` do vídeo pelo seu identificador único (o slug de TD-08). Resposta: `id`, `slug`, `title`, `processingStatus`, `processingErrorCode` (presente quando `failed`), os metadados extraídos desta TD (revisão AMB-4: `durationSeconds`, `width`, `height`, `videoCodec`, `audioCodec`, `containerFormat`, `bitRate`, `sizeBytes`, presentes quando `ready`) e as datas de criação/atualização. Vídeo de outro canal ou inexistente → 404 (mesma matriz de TD-10). Sem listagem nesta fase; a fase 04 (Gerenciamento de Vídeos e Canal) estende este recurso. _Rationale:_ sem uma leitura, o cliente não distingue "ainda processando" de "falhou com `NO_VIDEO_STREAM`" após o complete, e os testes e2e só conseguiriam verificar o status pelo banco.
- 2026-12-01 — Fixa o papel do `VideoResponse` e o erro de "não encontrado" (PB-2, PB-3): o corpo do `GET /videos/:slug` (revisão AMB-9) é o **`VideoResponse`**, em camelCase, reutilizado no `201` do initiate (dentro de `video`), no `202` do complete (`processingStatus: processing`) e no `202` do reprocessamento (rotas na revisão PB-1 de TD-02). O 404 de vídeo inexistente ou de outro canal usa o código de domínio **`VIDEO_NOT_FOUND`** (revisão PB-3 de TD-10). _Rationale:_ um único formato de vídeo em todas as respostas evita que o cliente tenha de conciliar representações diferentes do mesmo recurso.
- 2026-12-01 — Amplia o significado de `UNSUPPORTED_FORMAT` (PB-14; regra na revisão PB-14 de TD-13): além de container fora da allowlist segundo o ffprobe, cobre **ffprobe que sai com código diferente de zero ou sem JSON válido depois de um `HeadObject` bem-sucedido do original** (arquivo corrompido ou truncado). Continua permanente e não reprocessável; o conjunto fechado de `processing_error_code` não muda. _Rationale:_ o conjunto fechado da revisão AMB-7 não tinha onde encaixar o arquivo corrompido, e um código novo exigiria reabrir a máquina de estados.
- 2026-12-01 — Fixa o conteúdo de `container_format` (P-6): guarda o **`format_name` do ffprobe literal**, sem normalizar (ex.: `mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`). _Rationale:_ a revisão AMB-4 listou a coluna sem dizer o formato do valor; o literal é auditável e é o mesmo valor que a allowlist do worker (TD-13) já compara.
- 2026-12-01 — Fixa o tipo de `duration_seconds` (P-7): **`decimal(10,3)`** (milissegundos de precisão, até ~9,9 milhões de segundos). _Rationale:_ a revisão AMB-4 dizia só "decimal"; a migration precisa de precisão e escala explícitas, e 3 casas cobrem o que o ffprobe reporta de forma útil.
- 2026-12-01 — Fixa a omissão de campos no `VideoResponse` (P-8): campos que não se aplicam ao estado são **omitidos** (não enviados como `null`): `processingErrorCode` só aparece em `failed`; os metadados (revisão AMB-4) só aparecem em `ready`. Em `ready`, **`audioCodec` e `bitRate` podem vir `null`** (vídeo sem áudio / bit rate não reportado pelo ffprobe). _Rationale:_ distingue "não se aplica ao estado" (ausente) de "se aplica mas não existe" (`null`), o que deixa o contrato e o tipo do cliente sem ambiguidade.
- 2026-12-01 — Precisa o significado de `NO_VIDEO_STREAM` (IC-10, opção (a); regra na revisão IC-10 de TD-13): **nenhum stream de vídeo com `disposition.attached_pic = 0`** (inclui o arquivo cujos únicos streams de vídeo são capa/arte embutida) **ou** duração ≤ 0. Continua **permanente** e não reprocessável (reprocess → 409 `VIDEO_NOT_REPROCESSABLE`); o worker não faz retry. O conjunto fechado de `processing_error_code` e a máquina de estados não mudam. _Rationale:_ a definição da revisão AMB-7 ("sem stream de vídeo") contava streams de capa, e a seleção da revisão IC-9 de TD-07 os ignora; alinhar as duas evita que o caso caia como erro não tratado e vire `PROCESSING_ERROR` reprocessável.
- 2026-12-01 — Fixa a origem de `bit_rate` (PB-17; revisão AMB-4): a coluna guarda o **`format.bit_rate` do ffprobe** (bitrate total do container, em bits/s), convertido para inteiro; fica **`null`** quando o ffprobe não reporta `format.bit_rate` (campo ausente ou não numérico). **Não** usa o `bit_rate` do stream de vídeo. _Rationale:_ a revisão AMB-4 listou a coluna sem dizer de onde vem o valor; o `format.bit_rate` existe em qualquer container que o ffprobe consegue medir, enquanto o `bit_rate` por stream costuma faltar em Matroska/WebM, e um único campo de origem deixa o worker e o `bitRate` do `VideoResponse` (revisão P-8) sem ambiguidade.

---

## TD-12: Processing Failure and Abandoned-Upload Policy

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance"

**Context:** Processing can fail transiently (a storage hiccup during a remote read, a worker restart mid-transcode) or permanently (a corrupt file, no video stream, unsupported input). Uploads can also be abandoned midway, leaving multipart parts consuming storage and draft rows stuck in `awaiting_upload`. The user asked explicitly what happens when processing fails. Depends on TD-01 (retry mechanics) and TD-11 (states).

**Options:**

### Option A: Bounded automatic retry with permanent-error classification, then `failed` + owner re-trigger
- The job runs with `attempts: 3` and exponential backoff. The worker classifies errors: **permanent** errors (ffprobe finds no video stream, invalid data, duration 0) fail immediately without retry (`UnrecoverableError` in BullMQ). **Transient** errors retry. On final failure, set `processing_status = failed` and store a user-safe `processing_error`, and **keep the original** in storage. The owner can call `POST /videos/:id/reprocess` (re-enqueue, same `jobId` dedup). Abandoned uploads are handled by an S3 lifecycle rule `AbortIncompleteMultipartUpload` (e.g. 2 days) plus a periodic cleanup of `awaiting_upload` rows older than N days. Every job is **idempotent**: it overwrites deterministic keys from TD-03 and transitions status conditionally.
- **Pros:** Transient faults self-heal without user action, and corrupt files fail fast instead of burning three attempts. The user sees a clear terminal state and can retry. Storage does not leak from abandoned uploads.
- **Cons:** Requires error classification logic and a reprocess endpoint. A scheduled cleanup job is one more moving part (it can be a repeatable job on the same queue).

### Option B: Fail fast, no automatic retry
- Any error goes straight to `failed`, and the user must re-upload.
- **Pros:** The simplest logic.
- **Cons:** A transient storage blip forces the user to re-upload 10GB, which is a terrible UX for the exact scenario the plan worries about.

### Option C: Unbounded retry until success (dead-letter after a long window)
- Keep retrying with capped backoff for hours or days before giving up.
- **Pros:** Maximally tolerant of long outages.
- **Cons:** Corrupt files loop and waste CPU on the most expensive job type. The user waits indefinitely with no terminal signal.

**Recommendation:** **Option A (bounded retry + permanent-error short-circuit + reprocess + lifecycle cleanup)** — it separates "the world hiccupped" (retry) from "the file is bad" (fail now, tell the user), never forces a 10GB re-upload for a transient fault, and keeps storage clean of abandoned multipart parts. Suggested numbers: 3 attempts with exponential backoff starting at 30s, a lifecycle abort after 2 days, and a stale-draft cleanup after 7 days. These are tunable and can be adjusted later as a revision.

**Decision:** A (3 attempts with exponential backoff starting at 30s; permanent errors such as invalid files fail immediately without retry; owner-triggered reprocess endpoint; bucket lifecycle aborts incomplete multipart uploads after 2 days)

**Libraries:** bullmq, @aws-sdk/client-s3

**Revisions:**

- 2026-12-01 — Difere explicitamente a limpeza de rascunhos parados (AMB-6): nesta fase fica **apenas** a regra de lifecycle do bucket `AbortIncompleteMultipartUpload` após 2 dias. A linha `draft` e o slug de um upload abandonado permanecem no banco; o job de limpeza dessas linhas (o "stale-draft cleanup após 7 dias" sugerido na Recommendation) **não** faz parte da fase 03 e vai para o backlog como tarefa separada. _Rationale:_ o lifecycle já impede o vazamento de storage, que é o custo real; linhas `draft` órfãs são baratas e a política de limpeza (apagar × marcar `failed`, mecanismo, limiar) merece decisão própria.
- 2026-12-01 — Fixa o contrato do endpoint de reprocessamento (AMB-12): (1) **acesso**: somente o dono do canal (usuário autenticado). Vídeo de outro canal ou inexistente → 404 (mesma matriz do TD-10). (2) **elegibilidade**: só `failed` com `processing_error_code = PROCESSING_ERROR` é reprocessável. Qualquer outro estado (`draft`, `processing`, `ready`, ou `failed` com `INVALID_CONTENT` / `INVALID_SIZE` / `UNSUPPORTED_FORMAT` / `NO_VIDEO_STREAM`) → 409 `VIDEO_NOT_REPROCESSABLE` (envelope de phase-02-auth/TD-07). (3) **concorrência**: a transição `failed → processing` é um update condicional (`WHERE processing_status = 'failed' AND processing_error_code = 'PROCESSING_ERROR'`). Se nenhuma linha for afetada, a resposta é o mesmo 409, então a segunda chamada concorrente recebe 409. O mesmo update limpa `processing_error_code` (fica `NULL`) e incrementa um contador de tentativas persistido no vídeo. (4) **job**: cada reprocessamento enfileira um job com `jobId` novo `{videoId}-{n}`, em que `n` é o contador incrementado no passo (3). O job antigo que falhou fica retido pela dedup do BullMQ e não bloqueia o novo. O separador é `-`, não `:`, porque o BullMQ proíbe `:` em `jobId` customizado (separador de chave Redis). (5) **sucesso** → `202 Accepted`. _Rationale:_ o mesmo padrão de update condicional do complete (AMB-11) dá idempotência sob concorrência sem lock explícito. O `jobId` por tentativa evita que o job antigo, retido por `removeOnFail`, transforme o re-enqueue num no-op silencioso.
- 2026-12-01 — Fixa a compensação de enfileiramento no reprocessamento (AMB-13), opção (a), espelhando a revisão AMB-13 de TD-01: se o `add` do job `{videoId}-{n}` no BullMQ falhar depois do update condicional `failed → processing`, a API faz um update condicional compensatório `processing → failed` restaurando `processing_error_code = PROCESSING_ERROR` (o vídeo continua reprocessável) e responde **503** `QUEUE_UNAVAILABLE`. O contador de tentativas incrementado no passo (3) não é revertido — o próximo reprocessamento usa `n + 1`, o que mantém o `jobId` único. _Rationale:_ sem a compensação o vídeo ficaria preso em `processing` sem job, e o endpoint só aceita `failed` + `PROCESSING_ERROR`, então não haveria saída.
- 2026-12-01 — Amarra cada job a uma tentativa de processamento (AMB-14), opção (b): o contador de tentativas do passo (3) da revisão AMB-12 passa a ser a coluna **`processing_attempt`** do vídeo, incrementada no **mesmo update condicional** que leva o vídeo a `processing` — tanto no complete (`draft → processing`, primeira tentativa `n = 1`) quanto no reprocessamento (`failed → processing`). O job carrega esse `n` e o seu `jobId` é `{videoId}-{n}` nos dois caminhos (separador `-`, conforme a revisão AMB-12). A compensação de enqueue não reverte o contador (revisão AMB-13 desta TD; revisão IC-4 de TD-01). As regras do worker para um job cujo vídeo não está em `processing` ou está em outra tentativa ficam na revisão AMB-14 de TD-15. _Rationale:_ um `add` que dá timeout pode já ter sido aplicado no Redis (AOF o preserva). Sem o número da tentativa no job e no vídeo, esse job "fantasma" é indistinguível do job legítimo de um reprocessamento posterior e os dois escreveriam as mesmas chaves de TD-03/TD-15.
- 2026-12-01 — Fixa a expiração de uploads multipart incompletos no ambiente local (MinIO); **em produção (S3) fica a regra de lifecycle `AbortIncompleteMultipartUpload` de 2 dias**. A documentação oficial do MinIO (Context7 `/minio/docs`, `reference/s3-api-compatibility.rst`, seção "Differences from S3 APIs for Multipart Uploads") diz: "The `AbortIncompleteMultipartUpload` lifecycle action is not supported with `PutBucketLifecycle`" — e no código (`/minio/minio`, `internal/bucket/lifecycle/rule.go`) o campo está comentado com `FIXME`. O mecanismo nativo do MinIO é a configuração de servidor `api stale_uploads_expiry`, env **`MINIO_API_STALE_UPLOADS_EXPIRY`** ("set to expire stale multipart uploads older than this values", padrão `24h`), com **`MINIO_API_STALE_UPLOADS_CLEANUP_INTERVAL`** ("set to change intervals when stale multipart uploads are expired", padrão `6h`) (`/minio/minio`, `docs/config/README.md`). Configuração local: o serviço MinIO do `compose.yaml` define `MINIO_API_STALE_UPLOADS_EXPIRY=48h` (paridade com os 2 dias de produção) e mantém o intervalo no padrão; a regra de lifecycle `AbortIncompleteMultipartUpload` é aplicada só ao bucket S3, nunca enviada ao MinIO. Diferenças conhecidas em relação ao S3: a expiração do MinIO vale para o servidor inteiro (não por bucket nem por prefixo) e roda por varredura, então um upload incompleto pode sobreviver até um intervalo (~6h) além das 48h. A documentação consultada é a do branch principal; a imagem fixada em TD-05 (release de 2025-09) deve ser conferida no smoke do Compose. _Rationale:_ a validação levantou a dúvida se o MinIO aceita a regra de TD-12; a documentação confirma que não, e a variável de servidor é o equivalente documentado para o ambiente local.
- 2026-12-01 — Fixa a responsabilidade pela regra de lifecycle de produção: a regra `AbortIncompleteMultipartUpload` de 2 dias do bucket S3 de produção é **responsabilidade da infraestrutura** — configurada fora da aplicação e documentada no `CLAUDE.md`/README. A aplicação **não** aplica regras de lifecycle no boot (nenhuma chamada `PutBucketLifecycleConfiguration` no código). No ambiente local vale o `MINIO_API_STALE_UPLOADS_EXPIRY=48h` do serviço MinIO no `compose.yaml` (revisão anterior desta TD). _Rationale:_ a validação deixou para o plan-build quem aplica a regra; aplicá-la no boot exigiria permissão de administração do bucket na credencial da API e um caminho de código que nunca roda contra o MinIO (que não suporta a ação), enquanto a configuração do bucket é naturalmente de infraestrutura.
- 2026-12-01 — Fixa rota, formato e erro de "não encontrado" do reprocessamento (PB-1, PB-2, PB-3): `POST /videos/:slug/reprocess` (slug de TD-08, nunca o UUID); o `202` da revisão AMB-12 traz o `VideoResponse` (revisão PB-2 de TD-11); o 404 de vídeo inexistente ou de outro canal usa o código de domínio **`VIDEO_NOT_FOUND`** (revisão PB-3 de TD-10). _Rationale:_ a revisão AMB-12 fixava só o status 202 e o 404.
- 2026-12-01 — Fixa a release do MinIO conferida no smoke (PB-8): a imagem é a última release oficial de 2025-09, fixada por tag de release específica (revisão PB-8 de TD-05); o comportamento de `MINIO_API_STALE_UPLOADS_EXPIRY` citado na revisão de expiração local é conferido nessa tag com `docker pull` no smoke do Compose. _Rationale:_ a documentação consultada é a do branch principal, e só o smoke na tag fixada confirma o comportamento.
- 2026-12-01 — Fixa o limite de tempo do enfileiramento no reprocessamento (PB-13; regra na revisão PB-13 de TD-01): o `add` do job `{videoId}-{n}` tem limite de `QUEUE_ENQUEUE_TIMEOUT_MS` (padrão 5000 ms) e a conexão do produtor usa `enableOfflineQueue: false`; estourado o limite ou com erro de conexão, aplica-se a compensação da revisão AMB-13 desta TD e a resposta é **503** `QUEUE_UNAVAILABLE`. _Rationale:_ sem limite, o reprocessamento podia ficar pendurado com o Redis fora e a compensação não rodaria.

---

## TD-13: Upload Input Acceptance Policy and Content Validation

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** With direct-to-storage multipart (TD-02 A), **the API never sees the bytes until the upload is complete**. S3 cannot read the parts of an unfinished multipart upload, and presigned `UploadPart` URLs cannot constrain content. So a client that lies about the type (a 10GB PDF declared as `video/mp4`) cannot be stopped before its bytes land in storage. The question is how many gates there are, where they sit, and what happens to rejected bytes. Three facts shape the options: (1) the declared type and extension at initiate only catch honest mistakes; (2) **ffprobe is the only real authority**, but it accepts more than "video": a JPEG or GIF probes as a valid `image2`/`gif` input *with a video stream*, so "has a video stream" alone is not enough; (3) the accepted set is a contract read by the initiate DTO, the worker's probe check and the future frontend (`<input accept>`, error messages), hence Cross-layer. Depends on TD-02 (initiate/complete endpoints), TD-07 (probe step), TD-11 (states) and TD-12 (failure policy).

**Options:**

### Option A: Declared allowlist at initiate + ffprobe as the only content gate (in the worker)
- `POST /videos/uploads` rejects (422, no bytes transferred) when the declared MIME/extension is outside the allowlist or `size` is outside `1..10 GiB`. Complete enqueues the job unconditionally. The worker's first step is ffprobe: it requires `format_name` in the container allowlist, ≥1 `codec_type=video` stream and `duration > 0`; anything else is a permanent error → `failed` (`processing_error = unsupported_format`) and the object is deleted.
- **Pros:** One content authority (ffprobe), no byte-sniffing code in the API. A PDF fails in milliseconds (ffprobe reads a few KB over the presigned URL, TD-07).
- **Cons:** The client only learns of the rejection asynchronously (polling to `failed`), and a garbage upload still costs a job and a worker slot. Rejection ≠ "keep original for reprocess" (TD-12 A), so the delete-on-invalid-content rule must be explicit.

### Option B: A + magic-byte sniff at complete (synchronous rejection before enqueue)
- Same as A, plus `POST /videos/:id/upload/complete` reads the first ~4 KB of the object (ranged `GetObject`, `bytes=0-4095`) and checks the container signature: ISO-BMFF `ftyp` box at offset 4 (MP4/MOV/M4V) or EBML header `1A 45 DF A3` (WebM/MKV). On mismatch: 422 `UNSUPPORTED_MEDIA`, the object is deleted, the row goes to `failed`, **no job is enqueued**. ffprobe in the worker stays the authority for everything the signature cannot tell (audio-only MP4, corrupt streams, zero duration).
- **Pros:** The "10GB PDF" gets a synchronous error at complete and never reaches the queue. Cheap: one 4 KB range read per upload, a ~10-line signature check for two container families, no new dependency. Defense in depth without duplicating ffprobe's job.
- **Cons:** Two places know about container families (the API signature check and the worker's `format_name` allowlist), which must be kept consistent (one shared constants module mitigates it). Still cannot avoid the upload bandwidth of a lying client (no option can, with direct-to-storage).

### Option C: Accept any file; validate only in the worker via ffprobe (no declared allowlist)
- The initiate endpoint only checks size. Whatever FFmpeg can read is processed and normalized (TD-09 transcodes anything).
- **Pros:** Maximum leniency (AVI, FLV, MPEG-TS, WMV uploads "just work"). The least code.
- **Cons:** No early rejection even for honest mistakes, so users upload 10GB before learning it was wrong. Images and GIFs pass ffprobe as video. Transcoding exotic legacy formats is the most expensive and the least predictable path. The frontend has no `accept` list to show.

**Recommendation:** **Option B (declared allowlist + signature sniff at complete + ffprobe authority)** — every gate is placed at the earliest point where its information exists: honest mistakes stop at initiate with zero bytes moved, lying clients stop synchronously at complete before consuming a queue slot, and ffprobe catches whatever a signature cannot (audio-only, corrupt, zero-length). Contract values: **containers** MP4/M4V/MOV (ISO-BMFF) and WebM/MKV (Matroska); **declared MIME** `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` with extensions `.mp4 .m4v .mov .webm .mkv`; **size** `1 ≤ size ≤ 10 GiB` (10,737,418,240 bytes) declared at initiate and re-checked with `HeadObject` at complete (already in TD-02); **ffprobe acceptance** = `format_name` ∈ {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`} AND ≥1 video stream AND `duration > 0`. Codecs are **not** restricted here, because TD-09 normalizes any decodable codec. Content rejections (at complete or in the worker) are permanent: delete the object, `processing_status = failed` with a user-safe error code, no retry and no reprocess, which is a scoped exception to TD-12's "keep the original" rule (reprocessing cannot fix a non-video). Option A is a legitimate simplification if you accept async-only rejection.

**Decision:** B (declared allowlist `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` and size 1 byte–10 GiB at initiate; container signature check on the first 4 KB at complete → 422, object deleted, no job enqueued; ffprobe in the worker as final authority: allowed container, ≥1 video stream, duration > 0)

**Revisions:**

- 2026-12-01 — Fixa a relação entre assinatura e MIME declarado: a assinatura do container verificada nos primeiros 4 KB no complete precisa corresponder a **qualquer um dos formatos permitidos** (ISO-BMFF ou Matroska/WebM); **não** precisa coincidir com o `contentType` declarado no initiate. Assinatura fora da allowlist → 422 `INVALID_CONTENT` (sem mudança). _Rationale:_ navegadores e SOs rotulam MIME de forma inconsistente (`.mkv`/`.webm`, `.mov`/`.mp4` compartilham containers); exigir correspondência exata rejeitaria uploads válidos sem ganho de segurança, já que o ffprobe é a autoridade final.
- 2026-12-01 — Fixa a relação entre extensão e MIME no initiate (PB-10): a extensão do `fileName` **não precisa corresponder** ao `contentType`. Cada um é validado só contra a própria allowlist: extensões `.mp4`, `.mov`, `.webm`, `.mkv`; tipos `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`. _Rationale:_ pelo mesmo motivo da revisão anterior (navegadores e SOs rotulam de forma inconsistente e containers são compartilhados), cruzar os dois rejeitaria uploads válidos; assinatura e ffprobe continuam sendo os portões de conteúdo.
- 2026-12-01 — Fixa a classificação da falha do ffprobe (PB-14): se o `HeadObject` do original **funcionou** e o ffprobe sai com código **diferente de zero** ou **sem JSON válido**, a falha é **permanente**, com `processing_error_code = UNSUPPORTED_FORMAT` (arquivo corrompido ou truncado, como a fixture `truncated.mp4` de TD-14), sem retry. Falha no `HeadObject`, erro de rede ou de storage é **transitória** e entra no retry de TD-12. _Rationale:_ o `HeadObject` antes do probe separa "o storage está acessível e o objeto existe" de "o arquivo não é um vídeo legível", então uma saída inválida do ffprobe com o objeto acessível aponta para o conteúdo e não para a infraestrutura.
- 2026-12-01 — Confirma a remoção do `.m4v` da allowlist de extensões (IC-7): a allowlist de extensões do `fileName` no initiate fica **`.mp4`, `.mov`, `.webm`, `.mkv`** (quatro), como na revisão PB-10, e substitui a lista de cinco extensões (`.mp4 .m4v .mov .webm .mkv`) da Recommendation. A allowlist de tipos continua a do Decision — `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` —, **sem `video/x-m4v`**. A família ISO-BMFF continua aceita na assinatura do complete e no ffprobe (`mov,mp4,m4a,3gp,3g2,mj2`); só a extensão `.m4v` declarada deixa de passar no initiate. _Rationale:_ allowlist restringida por política — manter `.m4v` exigiria também aceitar `video/x-m4v` (rótulo que navegadores e SOs dão a esses arquivos), ampliando o contrato Cross-layer sem necessidade; um `.m4v` renomeado para `.mp4` passa nos portões de conteúdo normalmente.
- 2026-12-01 — Fixa a regra de bytes da assinatura do container (P-4), nos primeiros 4 KB lidos no complete: **Matroska/WebM** = EBML `1A 45 DF A3` no offset 0; **ISO-BMFF (MP4/MOV)** = tipo de caixa `ftyp` no offset 4; **QuickTime legado sem `ftyp`** = tipo de caixa `moov`, `mdat`, `wide`, `free` ou `skip` no offset 4. Qualquer outra coisa → `INVALID_CONTENT`. _Rationale:_ a Decision dizia só "container signature check"; MOVs antigos não têm `ftyp` e seriam rejeitados por engano se a regra checasse só ISO-BMFF moderno. O ffprobe no worker continua sendo a autoridade final.
- 2026-12-01 — Conta só streams de vídeo que não são capa na aceitação do ffprobe (IC-10), opção (a): o critério "≥1 stream de vídeo" da Recommendation passa a ser **≥1 stream de vídeo com `disposition.attached_pic = 0`**. Streams com `attached_pic = 1` (capa/arte embutida) não contam. Um arquivo cujos únicos streams de vídeo são capa (ex.: `.m4a`/`.mp4` de áudio com arte de álbum, declarado como `video/mp4`) passa na allowlist do initiate, na assinatura `ftyp` (P-4) e no `format_name`, mas é rejeitado no worker com `processing_error_code = NO_VIDEO_STREAM` (**permanente**, sem retry; revisão IC-10 de TD-11). O stream escolhido é o mesmo da revisão IC-9 de TD-07 (o primeiro com `attached_pic = 0`), então aceitação e seleção usam a mesma regra. A fixture `audio-only.m4a` de TD-14, ou uma variante com capa, cobre o caso. _Rationale:_ sem esta regra, o arquivo só com capa passava na aceitação, ficava sem `idxVideo` e caía num erro não tratado do worker. Esse erro seria tratado como transitório, terminaria em `PROCESSING_ERROR` e poderia ser reprocessado para sempre.
- 2026-12-01 — Fixa a comparação da extensão do `fileName` no initiate (PB-16): a extensão é comparada à allowlist (`.mp4`, `.mov`, `.webm`, `.mkv`) **sem distinção de maiúsculas/minúsculas**, então `VIDEO.MP4` ou `clip.Mov` são aceitos como `.mp4`/`.mov`. O `fileName` continua só validado, não persistido. _Rationale:_ câmeras e SOs (Windows, câmeras digitais) geram extensões em maiúsculas com frequência; rejeitá-las seria um falso negativo sem ganho de segurança, já que assinatura e ffprobe são os portões de conteúdo.

---

## TD-14: Test Strategy for the Queue Consumer, Video Worker and FFmpeg Pipeline

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** This phase adds the project's first queue consumer, its first external binary (ffprobe/ffmpeg) and its first object storage. `testing-guide-nestjs-project` covers none of them concretely: `artifacts/future-types.md` sketches a processor test only, and `references/external-systems.md` prescribes **a local-filesystem storage adapter** for tests, which **cannot exercise anything TD-02/TD-04/TD-10 depend on** (multipart, `ListParts`, presigned URLs, range reads, `Content-Disposition` override). Two practical constraints: (1) the suites run **inside the compose network** (the existing helpers default to `DB_HOST=db`), and the current `Dockerfile.dev` has no ffmpeg; (2) the full suite must stay fast and deterministic, because the Definition of Done requires it to pass on every task. Undecided: which layers hit real infra, how the test runner gets ffmpeg, how fixtures are produced, and how queue/storage state is isolated between tests. Depends on TD-01 (broker), TD-03/TD-04 (storage), TD-06 (worker topology), TD-07 (ffmpeg invocation) and TD-13 (rejection cases to cover).

**Options:**

### Option A: Pyramid with real Compose infra and real ffmpeg on tiny committed fixtures
- **Unit** (no I/O): ffprobe-JSON → metadata mapper, TD-13 acceptance rules, TD-12 error classifier, status transitions, fed with **captured real ffprobe JSON** outputs. **Integration** against the real compose services (Postgres, Redis, MinIO) and the real ffmpeg binary: storage adapter (multipart + presign + range GET), probe/thumbnail/remux/transcode on fixtures, and the processor's `process(job)` called directly (deterministic, no worker polling loop). **E2E** (supertest): initiate → PUT one part to the presigned URL → complete → assert job enqueued with `jobId = videoId`; plus one full-pipeline test that starts a real `Worker` in-process and awaits `job.waitUntilFinished(queueEvents)` with a timeout.
- **Pros:** Exercises exactly where the bugs live (ffmpeg arguments, the `format_name` allowlist, SigV4 host signing, CORS-free server paths, dedup by `jobId`). Same "real Docker services" philosophy already used for Postgres and Mailpit. With 1–2 s low-resolution fixtures, each ffmpeg call is tens to hundreds of ms.
- **Cons:** The test runner needs ffmpeg (an image change) and two more services up to run the suite. Integration tests must isolate shared Redis/MinIO state.

### Option B: Mock all external boundaries (mocked `execFile`, in-memory storage fake, mocked queue)
- Unit tests with canned stdout from `execFile`, a `Map`-backed storage fake and a mocked `Queue.add`; no new services needed by the suite.
- **Pros:** The fastest and most hermetic suite, with no image change.
- **Cons:** Proves nothing about the real contracts: wrong ffmpeg flags, a JPEG passing as video, a presigned URL signed for the wrong host or a broken multipart completion all pass green. Contradicts the project testing guide ("mocking configured libs hides configuration bugs", Postgres and SMTP tested for real).

### Option C: Testcontainers per suite (Redis, MinIO, an ffmpeg image) instead of the compose services
- Each integration suite starts its own disposable containers through the Docker API.
- **Pros:** Perfect isolation per suite, no shared state to clean up.
- **Cons:** The tests already run *inside* a compose container, so this needs Docker-socket access (Docker-in-Docker style), which is a security and setup burden. Container startup adds seconds per suite. Diverges from the existing pattern (shared compose `db`/`mailpit`) for no gain the cleanup techniques below cannot provide.

**Recommendation:** **Option A (pyramid on real Compose infra + real ffmpeg + tiny committed fixtures)** — it is the only option that tests the contracts this phase actually introduces, and it extends the testing philosophy the project already follows for Postgres and Mailpit. Concrete policy: **(1) ffmpeg in the dev/test image** — add the distro `ffmpeg` package to `Dockerfile.dev` (dev-only; the production API image stays ffmpeg-free per TD-06), so a single `npm test` / `npm run test:e2e` runs the whole suite in one container. **(2) Fixtures** — committed under `nestjs-project/test/fixtures/video/`, generated once by a committed script using ffmpeg's synthetic sources (`testsrc2` + `sine`, 2 s, 320×180) so they are reproducible and license-free, total < 1 MB: `h264-aac.mp4` (non-faststart, remux path), `vp9-opus.webm` (transcode path), `audio-only.m4a` (passes the signature sniff, fails ffprobe), `image.jpg` (the "probes as video" trap), `not-video.pdf` (fails the signature sniff), `truncated.mp4` (corrupt). Committed instead of generated at test time, so outputs do not drift with the ffmpeg version and the suite does not pay the generation cost. Assertions use tolerant checks (duration ±0.1 s, width/height exact, thumbnail is a decodable JPEG) instead of byte hashes. **(3) Isolation** — a test-only bucket (e.g. `S3_BUCKET=streamtube-media-test`) created in setup and keys removed per suite; a unique BullMQ `prefix` per test run plus `queue.obliterate({ force: true })` in `beforeEach`; Postgres keeps `cleanAllTables`. **(4) No 10GB test** — "≤ 10 GiB" is covered by DTO/`HeadObject` boundary tests and a single-part upload (S3 allows the last/only part to be below 5 MiB). The full-pipeline E2E is limited to one happy path and one TD-13 rejection, to keep wall-clock low. **Follow-up (separate task, not part of this TD):** update `testing-guide-nestjs-project` (`references/external-systems.md` Object Storage → MinIO; `artifacts/future-types.md` → this recipe) once TD-14 is decided.

**Decision:** A (pyramid on real Compose infra — Postgres, Redis, MinIO — plus real ffmpeg and tiny committed fixtures generated by script; ffmpeg installed in `Dockerfile.dev` so tests run in the container)

**Revisions:**

- 2026-12-01 — Fixa como os testes dentro do container exercitam URLs pré-assinadas (IC-1): as URLs continuam assinadas para `S3_PUBLIC_ENDPOINT` (TD-04 inalterado — o split interno/público não é colapsado no ambiente de teste). Nos testes de integração/e2e, um helper de teste envia a requisição pré-assinada para o endpoint interno (`S3_ENDPOINT`, nome do serviço no Compose, ex.: `http://minio:9000`) **preservando o header `Host` original** da URL assinada — o mesmo que um proxy reverso faria. Como a assinatura SigV4 cobre o header `Host` e não o endereço de rede, o MinIO valida a assinatura normalmente. Esse helper é usado pelas provas e2e do upload direto ao MinIO (revisão AMB-5 de TD-02) e do `Range` → `206 Partial Content` (revisão AMB-2 de TD-10). Sem `/etc/hosts`, sem alias de rede e sem igualar os dois endpoints. _Rationale:_ mantém o split de TD-04 exercitado de verdade nos testes, em vez de cobri-lo só por teste unitário.
- 2026-12-01 — Adia a atualização do skill de testes (PB-9): a atualização do `testing-guide-nestjs-project` (`references/external-systems.md` → MinIO; `artifacts/future-types.md` → receita desta TD), prevista no "Follow-up" da Recommendation, fica **fora do escopo desta fase** e vira tarefa separada de backlog. _Rationale:_ é documentação do skill, sem efeito no código desta fase.
- 2026-12-01 — Fixa a imagem do worker nos testes (PB-11; detalhes na revisão PB-11 de TD-06): o worker no Compose usa a imagem do `Dockerfile.dev`, que já ganha ffmpeg por esta TD, com o comando do entrypoint do worker. Os Dockerfiles de produção viram tarefa separada. _Rationale:_ mantém um único ambiente com ffmpeg para testes e worker local nesta fase.

---

## TD-15: Worker Output Write Path (Scratch Disk and Upload of `playback.mp4` / Thumbnail)

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo", "Serviço de armazenamento de arquivos (vídeos e thumbnails)"

**Context:** TD-07 settles the worker's *input* side (presigned, range-capable URL from the internal presigner). Nothing settles the *output* side, and two hard constraints make it a strategic choice: (1) `-movflags +faststart` (TD-09) makes ffmpeg rewrite the finished file to move the `moov` atom to the front, so the output **must be a seekable file**. It cannot go to stdout, so the worker needs **local scratch disk** about the size of the output (up to ~10 GiB for a remuxed 10 GiB upload; a transcode can come out larger or smaller than the input). (2) `PutObject` is capped at **5 GiB** on S3 and MinIO, so a 6–10 GiB `playback.mp4` needs a **multipart upload**. As things stand, a valid 6–10 GiB upload would reach `processing` and fail on every attempt, ending in `PROCESSING_ERROR`. Cleanup must also survive TD-12's 3 attempts: a SIGKILL or OOM in the middle of a job skips any `finally`, and the retry may run on the same container or another replica. The scratch location is a cross-component contract: a new env key in the Joi schema, a mount in `compose.yaml`, and the path the worker code writes to. Writing a fragmented MP4 (`frag_keyframe+empty_moov`) to stdout would avoid the disk, but it changes the playback format decided in TD-09, so it is not considered here. Depends on TD-02 (part size), TD-03 (keys), TD-06 (worker container), TD-07/TD-09 (ffmpeg invocations) and TD-12 (retries, lifecycle rule).

**Options:**

### Option A: Dedicated per-container scratch volume + per-job directory, upload with `@aws-sdk/lib-storage` `Upload`
- New key `WORKER_SCRATCH_DIR` (e.g. `/var/lib/streamtube/scratch`), mounted in the `video-worker` service as a volume private to each container (an anonymous volume, not shared between replicas). Each attempt uses `{WORKER_SCRATCH_DIR}/{videoId}/`. The directory is deleted with `rm -rf` **at the start** of the attempt (clears what a killed earlier attempt left behind; `jobId = videoId` means only one active job per video) and again in `finally`. On boot the worker empties the whole scratch dir, which is safe because nobody else uses it. Both outputs go up through `new Upload({ client, params: { Bucket, Key, Body: fs.createReadStream(path), ContentType }, partSize: 64 MiB, queueSize: 4 })`. The library sends a single `PutObject` when the body is smaller than one part (the thumbnail) and a multipart upload otherwise (`playback.mp4`: 10 GiB / 64 MiB = 160 parts). With `leavePartsOnError: false` (the default) it calls `AbortMultipartUpload` when it fails.
- **Pros:** One code path for both outputs, with no part, ETag or abort bookkeeping to write. Part size matches TD-02 (64 MiB), so it is one number for the whole bucket. Memory per job is bounded at about `queueSize × partSize` (≈ 256 MiB). Scratch size is set by the volume, not by Docker's image storage. Cleanup covers the three cases: normal end, error, and a killed process (start-of-attempt wipe plus boot sweep). An upload cut off by a kill leaves an incomplete multipart upload, which TD-12's 2-day `AbortIncompleteMultipartUpload` rule already removes.
- **Cons:** Adds one dependency (`@aws-sdk/lib-storage`, maintained in the same monorepo as `client-s3`, versions move together). A failed upload restarts from zero on the next attempt (parts are not reused across attempts). Disk budget = worker concurrency × ~10 GiB + margin, which must be documented next to the concurrency setting.

### Option B: Same scratch policy as A, manual multipart on `@aws-sdk/client-s3`
- `CreateMultipartUpload`, then `UploadPart` for each 64 MiB range of the file (`fs.createReadStream(path, { start, end })` with `ContentLength`), with our own concurrency limit, then `CompleteMultipartUpload` with the collected ETags and `AbortMultipartUpload` in `catch`. Thumbnail via a plain `PutObject`.
- **Pros:** No new dependency. Full control: parts can be read straight from the file without buffering in memory, and an attempt could in principle reuse parts already uploaded (`ListParts`).
- **Cons:** Re-implements what `Upload` already does (concurrency, ETag order, abort, small-body fallback), with more surface to test. Reusing parts across attempts is not worth much here: ffmpeg rewrites the output on every attempt and byte-identical output is not guaranteed, so a reused part could be corrupt. Two code paths (single PUT and multipart).

### Option C: `os.tmpdir()` in the container's writable layer, upload with `lib-storage` `Upload`
- No new env key or mount: the worker writes to `/tmp/{videoId}/` inside the container filesystem, with the same `rm -rf` at start and in `finally`, and the same `Upload` as in A.
- **Pros:** No change to `compose.yaml` or the env schema. The least wiring.
- **Cons:** 10 GiB files go into the overlay writable layer, which shares space with Docker's images and is slow for heavy writes. Nothing makes the space visible or limited, so disk-full shows up as a random ffmpeg error. Leftovers from a killed process survive `docker restart` and only go away when the container is recreated. `tmpfs` is not an alternative: it lives in RAM, and 10 GiB of RAM per job is not viable.

**Recommendation:** **Option A (dedicated per-container scratch volume + per-job dir + `lib-storage` `Upload`, 64 MiB parts)** — it is the only option that gives the 10 GiB output a known, visible home and cleans it up even when the process is killed, while reusing the part size of TD-02 and leaving the multipart mechanics to the official library instead of rewriting them. Write order inside the job: generate thumbnail and `playback.mp4` in the scratch dir → upload both to the TD-03 keys (deterministic keys, overwritten on retry) with `ContentType` `image/jpeg` / `video/mp4` so TD-10's presigned GET serves the right type → only then the conditional status transition to `ready` (TD-11/TD-12). Check that TD-12's lifecycle rule covers the `videos/` prefix, so it also catches an output upload cut off mid-way. Option B is worth it only if profiling shows `Upload`'s buffering (≈ 256 MiB per job) to be a problem. Option C is acceptable only as a dev shortcut.

**Decision:** A (dedicated per-container scratch volume `WORKER_SCRATCH_DIR` + per-job dir `{videoId}/` wiped at attempt start, in `finally` and on boot; both outputs uploaded via `@aws-sdk/lib-storage` `Upload` with 64 MiB parts)

**Libraries:** @aws-sdk/lib-storage, @aws-sdk/client-s3

**Revisions:**

- 2026-12-01 — Fixa o comportamento do worker para job "fantasma" ou de tentativa antiga (AMB-14), opção (b), em conjunto com a revisão AMB-14 de TD-12 (`processing_attempt`, job com `n` e `jobId` `{videoId}-{n}`, que substitui o `jobId = videoId` citado na Option A): (1) **guarda no início** — antes de limpar o diretório de scratch ou tocar no storage, o worker relê o vídeo; se ele **não estiver em `processing`** ou se **`processing_attempt` ≠ `n` do job**, o worker registra em log e **encerra o job com sucesso sem escrever nada** (sem transição, sem upload, sem retry). (2) **transições finais condicionais** — `processing → ready` e `processing → failed` só se aplicam com `processing_status = 'processing' AND processing_attempt = n`; se o update afetar 0 linhas, o resultado é descartado e apenas registrado em log (o job termina sem erro, sem retry do BullMQ). _Rationale:_ sem essa regra, um job fantasma deixado por um timeout de enqueue (revisões AMB-13/IC-4 de TD-01) gastaria um transcode de até 10 GiB num vídeo que já não está em `processing` e depois lançaria erro (retries inúteis do BullMQ) ou tentaria uma transição proibida por TD-11. Amarrar o job à tentativa também impede que o fantasma e o job do reprocessamento seguinte concluam o mesmo vídeo.
- 2026-12-01 — Fixa a identidade do diretório de scratch por job (AMB-15), substituindo o `{videoId}/` do Decision: o diretório temporário de cada job é nomeado pelo **ID do job** — `{videoId}-{n}/` sob `WORKER_SCRATCH_DIR` (mesmo `jobId` da revisão AMB-14 de TD-12) —, criado no início do job (depois da guarda de início da revisão AMB-14 desta TD) e removido em `finally`; o boot continua limpando o volume de scratch inteiro. Assim um job fantasma `n` e o job de reprocessamento `n + 1` do mesmo vídeo nunca compartilham arquivos. Para jobs "stalled": o ffmpeg/ffprobe roda via `execFile` assíncrono (TD-07), então o event loop do worker não fica bloqueado e o BullMQ renova o lock do job automaticamente (`lockRenewTime` = metade do `lockDuration`) durante transcodes longos. O worker usa o `lockDuration` padrão (30 s) com `maxStalledCount: 1` (padrão do BullMQ, explicitado na configuração), de modo que só um worker que morreu de fato faz o job ser reentregue; a checagem de tentativa da AMB-14 e o diretório por job evitam escrita cruzada. O worker registra em log o evento `stalled`. _Rationale:_ com `{videoId}/`, o job `n + 1` apagaria e sobrescreveria os arquivos em andamento do job `n` (dois ffmpeg escrevendo o mesmo `playback.mp4`), e o job sobrevivente poderia subir uma saída corrompida e marcar `ready`. A documentação do BullMQ (Context7 `/taskforcesh/bullmq`, "Important Notes" e `WorkerOptions`) liga o reprocessamento duplo a perda de lock por event loop bloqueado ou processo morto; com o processamento em processo filho assíncrono, só o segundo caso se aplica.
- 2026-12-01 — Fixa o caminho de scratch no ambiente local (PB-8): **`WORKER_SCRATCH_DIR=/var/lib/streamtube/scratch`**, montado num **volume próprio do container do worker** no `compose.yaml` (não compartilhado com a API). _Rationale:_ o plan-build não tinha valor fixado para a chave; o volume dedicado é o que esta TD já exige.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Processing queue technology | A — BullMQ + Redis (`@nestjs/bullmq`) | A |
| TD-02 | Cross-layer | Upload protocol (10GB + resume) | A — S3 multipart with presigned part URLs, direct-to-storage | A |
| TD-03 | Backend | Bucket and key layout | A — single private bucket, `videos/{videoUuid}/…` | A |
| TD-04 | Backend | Storage endpoint resolution for presigning | A — internal `S3_ENDPOINT` + `S3_PUBLIC_ENDPOINT` | A |
| TD-05 | Repo-wide | Local MinIO image source | A — last official image, pinned | A |
| TD-06 | Backend | Video worker runtime topology | A — same codebase, separate entrypoint + container | A |
| TD-07 | Backend | FFmpeg integration and input access | A — `execFile` ffprobe/ffmpeg over presigned URL | A |
| TD-08 | Cross-layer | Unique public video identifier (URL slug) | A — random 11-char base64url, unique-constrained | A |
| TD-09 | Cross-layer | Playback format for streaming | B — single normalized MP4, remux-first | B |
| TD-10 | Cross-layer | Delivery for streaming and download | A — presigned GET + `Content-Disposition` override | A |
| TD-11 | Cross-layer | Video status model | B — orthogonal `processing_status` (publication in phase 04) | B |
| TD-12 | Backend | Processing failure and abandoned-upload policy | A — bounded retry + permanent-error short-circuit + reprocess + lifecycle cleanup | A |
| TD-13 | Cross-layer | Upload input acceptance policy and content validation | B — declared allowlist + signature sniff at complete + ffprobe authority | B |
| TD-14 | Backend | Test strategy for queue consumer, worker and FFmpeg | A — pyramid on real Compose infra + real ffmpeg + tiny committed fixtures | A |
| TD-15 | Backend | Worker output write path (scratch disk + upload of playback/thumbnail) | A — per-container scratch volume + per-job dir + `lib-storage` `Upload` (64 MiB parts) | A |

**Dependencies:** TD-06 and TD-12 depend on TD-01 · TD-04 depends on TD-02/TD-03 · TD-07's remote-input approach depends on TD-03/TD-04 · TD-10 depends on TD-03, TD-08 and TD-09 · TD-12 depends on TD-11 · TD-13 depends on TD-02, TD-07, TD-11 and TD-12 (it adds a scoped exception to TD-12's keep-original rule for content rejections) · TD-14 depends on TD-01, TD-03, TD-04, TD-06, TD-07 and TD-13 · TD-15 depends on TD-02, TD-03, TD-06, TD-07, TD-09 and TD-12.
