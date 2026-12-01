---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-01T15:51:02-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-01T20:41:49-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-01T15:52:26-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-01T15:52:26-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-01T15:52:26-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-01T15:52:26-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-01T15:51:02-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified._

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** _None named explicitly in the phase body._

**Deferred subprojects:** _None._

**Sequencing notes:** "> Depende de: Fase 01, Fase 02". Intro sentence: "Upload de arquivos grandes sem travar o sistema, processamento automático do vídeo e geração de URL única."

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta (> Depende de: Fase 01)
- **Phase 04:** Gerenciamento de Vídeos e Canal (> Depende de: Fase 02, Fase 03)

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Processing Queue Technology | decided | A (BullMQ + Redis via @nestjs/bullmq) | @nestjs/bullmq, bullmq |
|     └─ Last revision: 2026-12-01 — Fixa a imagem do Redis no Compose (P-1): `redis:7.4-alpine`, appendonly yes, vol… | | | | | | |
| phase-03-videos/TD-02 | phase | Cross-layer | Upload Protocol for up to 10GB with Resume | decided | A (S3 multipart, presigned part URLs, direct-to-storage) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-01 — Torna o complete retomável (IC-8): draft + objeto presente → continua tamanho → as… | | | | | | |
| phase-03-videos/TD-03 | phase | Backend | Bucket and Object Key Layout | decided | A (single private bucket; keys videos/{videoUuid}/…) | — |
|     └─ Last revision: 2026-12-01 — Persiste as chaves de storage na linha do vídeo (original_key, playback_key, thu… | | | | | | |
| phase-03-videos/TD-04 | phase | Backend | Storage Endpoint Resolution for Presigned URLs (Docker vs… | decided | A (internal S3_ENDPOINT + S3_PUBLIC_ENDPOINT) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-01 — Aplica o erro de indisponibilidade do storage (P-3): 503 STORAGE_UNAVAILABLE, es… | | | | | | |
| phase-03-videos/TD-05 | phase | Repo-wide | Local MinIO Image Source | decided | A (last official MinIO image, pinned) | — |
|     └─ Last revision: 2026-12-01 — Fixa as imagens do ambiente local (PB-8): MinIO release 2025-09 por tag; aws-cli… | | | | | | |
| phase-03-videos/TD-06 | phase | Backend | Video Worker Runtime Topology | decided | A (same codebase, separate entrypoint + own Compose container with ffmpeg) | — |
|     └─ Last revision: 2026-12-01 — Adia os Dockerfiles de produção (PB-11): worker usa a imagem do Dockerfile.dev n… | | | | | | |
| phase-03-videos/TD-07 | phase | Backend | FFmpeg Integration and Input Access | decided | A (execFile ffprobe/ffmpeg with presigned-URL input) | — |
|     └─ Last revision: 2026-12-01 — Ajusta o mapeamento P-5 (IC-9): -map 0:{idxVideo} e, se houver áudio, -map 0:{… | | | | | | |
| phase-03-videos/TD-08 | phase | Cross-layer | Unique Public Video Identifier (URL Slug) | decided | A (random 11-char base64url slug, unique constraint, retry on collision) | — |
| phase-03-videos/TD-09 | phase | Cross-layer | Playback Format for Streaming | decided | B (single normalized MP4 H.264/AAC +faststart; remux or transcode) | — |
|     └─ Last revision: 2026-12-01 — Ajusta o mapeamento de playback.mp4 (IC-9): -map 0:{idxVideo} e, se houver áud… | | | | | | |
| phase-03-videos/TD-10 | phase | Cross-layer | Delivery Mechanism for Streaming and Download | decided | A (short-lived presigned GET URLs; download via Content-Disposition: attachment; file playback.mp4) | @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-01 — Aplica o throttling das rotas de vídeo (P-2): playback/download sob @Throttle 12… | | | | | | |
| phase-03-videos/TD-11 | phase | Cross-layer | Video Status Model | decided | B (orthogonal processing_status; visibility column in phase 04) | — |
|     └─ Last revision: 2026-12-01 — Fixa a omissão de campos no VideoResponse (P-8): campos não aplicáveis são omiti… | | | | | | |
| phase-03-videos/TD-12 | phase | Backend | Processing Failure and Abandoned-Upload Policy | decided | A (3 attempts, exp. backoff from 30s; permanent errors fail fast; reprocess endpoint; lifecycle aborts multipart after 2 days) | bullmq, @aws-sdk/client-s3 |
|     └─ Last revision: 2026-12-01 — Fixa o limite de tempo do enfileiramento no reprocessamento (PB-13): 503 QUEUE_U… | | | | | | |
| phase-03-videos/TD-13 | phase | Cross-layer | Upload Input Acceptance Policy and Content Validation | decided | B (MIME allowlist + size 1B–10GiB at initiate; 4KB signature check at complete → 422; ffprobe final authority) | — |
|     └─ Last revision: 2026-12-01 — Fixa a regra de bytes da assinatura do container (P-4): EBML, ftyp, QuickTime le… | | | | | | |
| phase-03-videos/TD-14 | phase | Backend | Test Strategy for the Queue Consumer, Video Worker and FFm… | decided | A (pyramid on real Compose infra + real ffmpeg + committed tiny fixtures; ffmpeg in Dockerfile.dev) | — |
|     └─ Last revision: 2026-12-01 — Fixa a imagem do worker nos testes (PB-11): worker usa a imagem do Dockerfile.de… | | | | | | |
| phase-03-videos/TD-15 | phase | Backend | Worker Output Write Path (Scratch Disk and Upload of playba… | decided | A (per-container scratch volume WORKER_SCRATCH_DIR + per-job dir; uploads via lib-storage Upload, 64 MiB parts) | @aws-sdk/lib-storage, @aws-sdk/client-s3 |
|     └─ Last revision: 2026-12-01 — Fixa o caminho de scratch no ambiente local (PB-8): WORKER_SCRATCH_DIR=/var/lib/… | | | | | | |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03, phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-14, phase-03-videos/TD-15 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-14 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, phase-03-videos/TD-04, phase-03-videos/TD-12, phase-03-videos/TD-13 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-11 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-11, phase-03-videos/TD-12, phase-03-videos/TD-13, phase-03-videos/TD-14, phase-03-videos/TD-15 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-06, phase-03-videos/TD-07, phase-03-videos/TD-14, phase-03-videos/TD-15 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-08 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-04, phase-03-videos/TD-09, phase-03-videos/TD-10 |
| Download do vídeo pelo usuário | phase-03-videos/TD-10 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** this is the job-queue path NestJS documents first-party. Dedup via `jobId`, retries with backoff and stalled-job recovery come out of the box, and those are exactly the failure modes of minutes-long FFmpeg jobs. The cost is one Redis container. **Honest note:** pg-boss (B) is a strong alternative if you'd rather not add Redis. It trades official integration for transactional enqueue and zero new infra, and for a single job type at MBA scale it is a legitimate choice.
**Libraries:** @nestjs/bullmq, bullmq

**Revisions:**
- 2026-12-01 — Fixa a falha de enfileiramento após a transição para `processing` (AMB-13), opção (a) + AOF: a ordem das escritas é (1) update condicional no Postgres para `processing`, (2) `add` do job no BullMQ. Se o `add` falhar (Redis fora do ar ou timeout), a API faz um **update condicional compensatório** (só aplica se o vídeo ainda estiver em `processing`) de volta ao estado anterior — `processing → draft` no complete (TD-02/TD-11 transição (1)); `processing → failed` com `processing_error_code = PROCESSING_ERROR` no reprocessamento (TD-12) — e responde **503** com código de domínio `QUEUE_UNAVAILABLE` (envelope de phase-02-auth/TD-07), para o cliente tentar de novo. O serviço Redis do Compose sobe com **persistência AOF** (`appendonly yes`) e volume, para os jobs aceitos sobreviverem a um restart. A perda de um job já aceito fora desses casos é risco aceito e documentado. _Rationale:_ BullMQ não oferece enqueue transacional com o Postgres; a compensação mantém a máquina de estados fechada de TD-11 sem outbox nem sweeper, e o AOF cobre o caso residual de restart do Redis.
- 2026-12-01 — Ajusta o alvo da compensação de enfileiramento no **complete** (IC-4), opção (b), substituindo o `processing → draft` da revisão AMB-13 acima: se o `add` do job falhar depois do `CompleteMultipartUpload` e do update condicional `draft → processing`, o update condicional compensatório (só aplica se o vídeo ainda estiver em `processing`) leva o vídeo para **`failed` com `processing_error_code = PROCESSING_ERROR`** — transição (4) `processing → failed` de TD-11, já permitida — e **não** de volta para `draft`. A resposta continua **503** `QUEUE_UNAVAILABLE`. O objeto montado permanece no storage na chave de TD-03; o cliente se recupera pelo endpoint de reprocessamento de TD-12 (o vídeo fica elegível por ter `PROCESSING_ERROR`), que já tem a sua própria compensação de enqueue (volta a `failed` + `PROCESSING_ERROR`). Nenhum reenvio de bytes é necessário. Um novo complete sobre esse vídeo cai na regra de TD-02 (revisão AMB-11) para vídeo fora de `draft` → 409 `VIDEO_NOT_IN_UPLOAD`. A compensação do reprocessamento (TD-12, revisão AMB-13) fica inalterada. _Rationale:_ depois do `CompleteMultipartUpload` o `uploadId` já foi consumido; voltar para `draft` faria o complete repetido receber `NoSuchUpload` → 410 `UPLOAD_EXPIRED` e forçaria o reenvio de até 10 GiB por uma falha transitória do Redis (contrariando TD-12), além de deixar o objeto montado órfão. Levar para `failed` + `PROCESSING_ERROR` reaproveita o objeto e o caminho de reprocessamento existente, sem nova transição na máquina de estados.
- 2026-12-01 — Fixa o limite de tempo do enfileiramento (PB-13): o `add` do job no BullMQ tem limite de **5000 ms**, configurável por **`QUEUE_ENQUEUE_TIMEOUT_MS`** (inteiro positivo, em milissegundos, padrão `5000`, validado no schema Joi do `ConfigModule` como as demais chaves de phase-01-configuracao-base). Estourado o limite ou com erro de conexão, a API trata o `add` como falho, aplica a compensação das revisões AMB-13 e IC-4 desta TD (complete e reprocessamento terminam em `failed` + `PROCESSING_ERROR`) e responde **503** `QUEUE_UNAVAILABLE`. A conexão Redis do **produtor** (a `Queue` usada pela API) usa **`enableOfflineQueue: false`**, para o `add` falhar na hora quando o Redis está fora em vez de ficar retido no cliente à espera da reconexão. Um `add` que estoura o limite mas chega a ser aplicado no Redis vira job "fantasma" e é descartado pela guarda de tentativa (revisões AMB-14 de TD-12 e de TD-15). _Rationale:_ o cliente ioredis do BullMQ, por padrão, guarda comandos enquanto reconecta e pode esperar sem fim; sem limite e sem `enableOfflineQueue: false` a requisição do complete ou do reprocessamento ficaria pendurada e a compensação nunca rodaria.
- 2026-12-01 — Fixa a imagem do Redis no Compose (P-1): o serviço `redis` usa a imagem oficial **`redis:7.4-alpine`** (tag fixada, conferida com `docker pull` no smoke), com **`appendonly yes`** e **volume nomeado** para os dados. _Rationale:_ o plan-build não tinha imagem nem persistência fixadas; tag fixa evita drift entre máquinas, e o AOF já assumido na revisão AMB-13 só vale se estiver ligado e com o diretório de dados num volume.

### phase-03-videos/TD-02

**Recommendation:** it is the only option that satisfies both requirements at once. The API never touches the bytes (no performance impact), and S3 multipart gives resume natively. Contract parameters: fixed `partSize` of 64 MiB (10GB ≈ 160 parts, well under S3's 10,000-part limit and above its 5 MiB minimum). Per-part presigned URLs are issued in batches with a short TTL (e.g. 1h) and re-requestable on resume. Completion is triggered **by the client** calling the complete endpoint. After completing, the API runs `HeadObject` and rejects the upload if the size exceeds 10GB, which closes the gap that presigned parts cannot enforce total size. tus (B) is the better choice only if the API is *meant* to sit in the data path.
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

### phase-03-videos/TD-03

**Recommendation:** this phase has one consumer flow, and draft and unlisted videos (phase 04) must not leak, so private-by-default with presigned reads is the safe baseline. The per-video prefix keeps deletion and cost accounting trivial. Use the internal UUID, not the public slug, in keys. Add an `AbortIncompleteMultipartUpload` lifecycle rule (see TD-12). Revisit C only if thumbnail presigning shows up as a cost in phase 07 listings.
**Libraries:** —

**Revisions:**
- 2026-12-01 — Persiste as chaves de storage na linha do vídeo em vez de derivá-las do UUID no código: `original_key` (NOT NULL, gravada ao criar o rascunho com `videos/{videoUuid}/original`), `playback_key` e `thumbnail_key` (nullable, gravadas pelo worker no mesmo update condicional da transição para `ready`, com `videos/{videoUuid}/playback.mp4` e `videos/{videoUuid}/thumbnail.jpg`). O layout (bucket privado único, prefixo `videos/{videoUuid}/`) e a Option A não mudam. API (presign, `HeadObject`, entrega de TD-10) e worker (leitura do original, TD-07) passam a ler a chave da coluna. _Rationale:_ o registro do vídeo passa a dizer onde estão o arquivo e o thumbnail sem depender de convenção espalhada no código. `playback_key`/`thumbnail_key` nulos até `ready` também deixam explícito que os derivados ainda não existem.

### phase-03-videos/TD-04

**Recommendation:** it is the only option that keeps the project's Docker networking rule intact and still yields browser-valid signatures, at the cost of one extra env key. Canonical keys: `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE` (`true` for MinIO). Library: `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (production is S3, so the AWS SDK v3 is the natural client. The MinIO JS SDK would be a dev-only detour).
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-01 — Fixa qual endpoint assina cada URL pré-assinada (AMB-8): **dois presigners**. (1) Um configurado com `S3_PUBLIC_ENDPOINT`, usado **só** para URLs entregues a clientes — partes do upload (TD-02), streaming e download (TD-10). (2) Um configurado com `S3_ENDPOINT` (nome do serviço no Compose, ex.: `http://minio:9000`), usado pelo worker para gerar as URLs internas que o ffprobe/ffmpeg leem (TD-07). Nenhuma URL interna é entregue a cliente e nenhuma URL pública é consumida por processo dentro do Compose. _Rationale:_ ffmpeg dentro do container não alcança o endpoint público (ex.: `http://localhost:9000` em dev) e não consegue aplicar o truque de preservar o `Host` usado nos testes (TD-14); um presigner interno respeita a regra de rede Docker do projeto sem colapsar o split.
- 2026-12-01 — Fixa o bucket do ambiente local (PB-8): **`S3_BUCKET=streamtube-videos`** no dev (`.env`/`.env.example` e o serviço `storage-init` da revisão de TD-05). Produção define o próprio valor. _Rationale:_ o plan-build não tinha valor fixado para a chave no ambiente local.
- 2026-12-01 — Fixa a validade da URL pré-assinada **interna** usada pelo ffprobe/ffmpeg (PB-12; detalhes na revisão PB-12 de TD-07): **21600 s (6 h)** por padrão, configurável por **`WORKER_INPUT_URL_TTL_SECONDS`** (Joi: inteiro positivo, máximo `604800`), aplicada só ao presigner interno da revisão AMB-8. _Rationale:_ a URL interna nunca sai do Compose, então uma validade longa não aumenta a janela de vazamento como nas URLs de cliente.
- 2026-12-01 — Aplica o erro de indisponibilidade do storage (P-3; regra na revisão P-3 de TD-02) aos dois clientes/presigners desta TD: erro de rede ou inesperado do endpoint interno (`S3_ENDPOINT`) nas chamadas da API → **503** `STORAGE_UNAVAILABLE`, estado do vídeo inalterado, detalhe só no log. _Rationale:_ a separação interno/público não muda a semântica de falha; o código de domínio é único para qualquer indisponibilidade do storage.

### phase-03-videos/TD-05

**Recommendation:** MinIO here is a **dev-only stand-in for S3** (production uses S3 itself), never internet-exposed, so a frozen but official image is the lowest-risk, zero-maintenance choice. Note in `compose.yaml` why it is pinned. Switch to B if MinIO is ever used in a shared or HML environment that needs patches.
**Libraries:** —

**Revisions:**
- 2026-12-01 — Define quem cria o bucket `S3_BUCKET` no ambiente local: um serviço one-shot **`storage-init`** no `compose.yaml`, com a imagem oficial `amazon/aws-cli`, roda `aws s3api create-bucket` contra o MinIO (`--endpoint-url` = nome do serviço no Compose) depois que o MinIO fica `service_healthy`. Ele é idempotente: o erro `BucketAlreadyOwnedByYou` conta como sucesso. `nestjs-api` e o worker dependem dele com `condition: service_completed_successfully`. A aplicação **nunca** cria buckets: em produção o bucket é provisionado pela infraestrutura, assim como a regra de lifecycle (revisão de TD-12). Os testes continuam criando o próprio bucket de teste, como TD-14 já define. _Rationale:_ o plan-build deixou em aberto quem cria o bucket. Criar no boot exigiria permissão de administração na credencial da API e um caminho de código que nunca roda em produção, e o init no Compose mantém o setup local fora da aplicação.
- 2026-12-01 — Fixa as imagens do ambiente local (PB-8): o MinIO usa a **última release oficial de 2025-09**, fixada pela **tag de release específica** (`RELEASE.2025-09-…`), e o `storage-init` usa uma **tag 2.x específica** de `amazon/aws-cli`; nunca `latest`. As duas tags são conferidas com `docker pull` no smoke do Compose durante a implementação. _Rationale:_ o plan-build não tinha as tags exatas; `latest` quebraria a reprodutibilidade, e o MinIO não publica mais releases oficiais depois de 2025-09.

### phase-03-videos/TD-06

**Recommendation:** it honours the diagram's separate worker container and the CPU isolation requirement, while keeping the `Video` entity and status enum in one place, which the API and worker must agree on byte-for-byte. Depends on TD-01 (with BullMQ the worker module registers the `@Processor`. With pg-boss it calls `boss.work()`).
**Libraries:** —

**Revisions:**
- 2026-12-01 — Adia os Dockerfiles de produção (PB-11): as imagens de produção da API (sem ffmpeg) e do worker (com ffmpeg) ficam **fora do escopo desta fase** e viram tarefa separada de backlog. Nesta fase o worker no Compose usa a **imagem do `Dockerfile.dev`** (que ganha ffmpeg, TD-14) com o comando do entrypoint do worker. _Rationale:_ o repositório só tem `Dockerfile.dev` e nenhum TD fixava a criação das imagens de produção nesta fase; reaproveitar a imagem de dev entrega a topologia de dois containers sem abrir um escopo de build de produção.

### phase-03-videos/TD-07

**Recommendation:** this phase runs three well-known FFmpeg invocations (probe, thumbnail, and possibly a remux or transcode). A wrapper adds risk without real leverage, and range-based remote input avoids paying a 10GB download to read metadata and one frame. Install ffmpeg from the distro package in the worker Dockerfile (TD-06).
**Libraries:** —

**Revisions:**
- 2026-12-01 — Fixa o endpoint da URL de entrada do ffprobe/ffmpeg (AMB-8): o worker gera a URL pré-assinada de leitura do objeto com o presigner **interno**, configurado com `S3_ENDPOINT` (nome do serviço no Compose), nunca com o presigner público de TD-04. A entrada continua sendo uma URL HTTP com suporte a `Range` (sem `pipe:0`), preservando o probe e a extração de frame sem baixar o arquivo inteiro. _Rationale:_ a URL assinada para `S3_PUBLIC_ENDPOINT` não é alcançável de dentro do container do worker; o stream via stdin perderia o seek por range que justifica esta opção.
- 2026-12-01 — Fixa o frame e o formato do thumbnail: o frame é extraído em **10% da duração** (`-ss` antes de `-i`, seek por range); se a duração for **menor que 1 s**, usa o **primeiro frame**. Saída **JPEG** com **largura máxima de 1280 px**, mantendo a proporção (sem upscale de vídeos mais estreitos). _Rationale:_ o primeiro frame costuma ser preto ou um fade-in; 10% é um ponto representativo e barato de buscar, e 1280 px cobre a exibição sem gerar thumbnails pesados.
- 2026-12-01 — Ajusta a imagem do worker nesta fase (PB-11; detalhes na revisão PB-11 de TD-06): o ffmpeg/ffprobe vem do `Dockerfile.dev`, que o worker no Compose usa com o comando do seu entrypoint. A imagem de produção do worker (ffmpeg do pacote da distro) fica para tarefa separada. _Rationale:_ sem Dockerfile de produção nesta fase, a imagem de dev é a única com ffmpeg.
- 2026-12-01 — Fixa a validade da URL pré-assinada interna de entrada (PB-12): **21600 s (6 h)** por padrão, configurável por **`WORKER_INPUT_URL_TTL_SECONDS`** (Joi: inteiro positivo, máximo `604800`), gerada pelo presigner interno (revisão AMB-8). Se ela expirar no meio de um transcode (o S3 valida a expiração em cada requisição `Range` do ffmpeg), a falha é **transitória** e o job entra no retry de TD-12, que gera uma URL nova na próxima tentativa. _Rationale:_ o transcode de um arquivo de até 10 GiB pode durar horas e faz várias requisições `Range`; 6 h cobre o caso comum, e o retry cobre o resto sem marcar como permanente um vídeo válido.
- 2026-12-01 — Fixa a seleção de streams (P-5): com vários streams, os metadados vêm do **primeiro stream de vídeo que não seja capa** (`disposition.attached_pic = 0`) e do **primeiro stream de áudio**; o ffmpeg mapeia **`-map 0:v:0 -map 0:a:0?`** (o mesmo par) tanto no remux/transcode (TD-09) quanto no thumbnail. _Rationale:_ arquivos com capa embutida (MP4/MKV com `attached_pic`) ou várias faixas fariam o ffprobe e o ffmpeg escolherem streams diferentes; fixar o par mantém metadados e saída coerentes. O `?` deixa o áudio opcional (vídeo sem áudio).
- 2026-12-01 — Ajusta o mapeamento da revisão P-5 (IC-9), opção (b): o worker escolhe no JSON do ffprobe o **`index` absoluto** do stream de vídeo (o primeiro com `disposition.attached_pic = 0`) e do primeiro stream de áudio. O ffmpeg mapeia **por esses índices**: **`-map 0:{idxVideo}`** e, **só se houver áudio**, **`-map 0:{idxAudio}`**. Isso vale para o remux/transcode (TD-09) e para o thumbnail, que usa só `-map 0:{idxVideo}`. O especificador `-map 0:v:0 -map 0:a:0?` deixa de ser usado. _Rationale:_ no ffmpeg, `v` casa com todo stream de vídeo, capas (`attached_pic`) incluídas. Por isso `0:v:0` podia pegar a capa enquanto os metadados e a decisão remux × transcode vinham da faixa real. Mapear pelo índice que o ffprobe escolheu faz os dois usarem a mesma fonte de verdade.

### phase-03-videos/TD-08

**Recommendation:** it is the only option that is short, conflict-free by DB guarantee, *and* non-enumerable. The last property matters as soon as phase 04 introduces unlisted videos. Generate it when the draft row is created (TD-02) so the URL exists from the start of the upload.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** this is the smallest step that *reliably* meets "streaming without full download" for arbitrary uploads. Option A silently fails on common inputs, and Option C's multi-rendition pipeline is a scope jump this phase does not need. To keep the door open for HLS later without a contract break, expose playback through an API endpoint that returns a playback URL (TD-10) instead of hard-coding object URLs in the frontend.
**Libraries:** —

**Revisions:**
- 2026-12-01 — Fixa os parâmetros do transcode: quando o remux não basta (codec de vídeo ≠ H.264 ou de áudio ≠ AAC), o worker transcodifica com vídeo **H.264 via `libx264` (`-preset veryfast -crf 23`)** e áudio **AAC 128 kbps**, sempre com **`-movflags +faststart`**. Vídeo sem faixa de áudio continua sem áudio. _Rationale:_ `veryfast`/CRF 23 equilibra tempo de CPU e qualidade para um único rendition; fixar os valores torna o pipeline determinístico e testável com fixtures.
- 2026-12-01 — Aplica a seleção de streams (P-5; regra na revisão P-5 de TD-07) ao remux/transcode: a saída `playback.mp4` contém só o par mapeado por **`-map 0:v:0 -map 0:a:0?`** — o mesmo vídeo (não capa) e áudio usados para os metadados e para a decisão remux × transcode. _Rationale:_ a decisão de remux depende dos codecs do stream escolhido; mapear outro stream invalidaria essa decisão.
- 2026-12-01 — Ajusta o mapeamento da saída `playback.mp4` (IC-9; regra na revisão IC-9 de TD-07): o remux/transcode mapeia pelos **índices absolutos** escolhidos no ffprobe, com **`-map 0:{idxVideo}`** e, se houver áudio, **`-map 0:{idxAudio}`**. Isso substitui o `-map 0:v:0 -map 0:a:0?` da revisão P-5. _Rationale:_ `0:v:0` pode casar com uma capa (`attached_pic`) que vem antes da faixa real. Com isso a saída deixaria de ser o stream cujos codecs decidiram entre remux e transcode.

### phase-03-videos/TD-10

**Recommendation:** the API keeps authority over *who* may watch while storage carries the bytes, exactly as the diagram draws it. Set the playback TTL above the maximum supported duration and document the "re-request on 403" rule for the frontend player. Download serves `playback.mp4` (the playable normalized file) unless you decide to keep and serve the original (ties to TD-03/TD-12 retention).
**Libraries:** @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-01 — Fixa a matriz de acesso desta fase (AMB-2): somente o dono do canal (usuário autenticado) obtém as URLs de streaming e de download, e só quando `processing_status = ready`. Vídeo de outro canal ou inexistente → 404 (não revela existência). Vídeo do dono que não está `ready` → 409 com código de domínio `VIDEO_NOT_READY` (envelope de phase-02-auth/TD-07). Acesso anônimo/público depende de publicação e visibilidade (fases 04 e 05) e fica fora desta fase. "Streaming funcionando" é comprovado por teste de API/E2E: requisição com header `Range` na URL pré-assinada retorna `206 Partial Content`. _Rationale:_ a fase 03 não tem conceito de publicação; liberar acesso anônimo agora vazaria rascunhos.
- 2026-12-01 — Fixa validade e arquivo das URLs de entrega (pontos não bloqueantes da validação, iteração 9): (1) as URLs pré-assinadas de streaming e de download valem **1 hora** por padrão, configurável por variável de ambiente. O S3 valida a expiração só no início de cada requisição, então um download longo já iniciado não é interrompido. Se o player ou o cliente receber 403 por expiração (inclusive numa requisição `Range` de seek feita depois do prazo), ele pede uma nova URL à API. (2) O download entrega o `playback.mp4` normalizado com `ResponseContentDisposition: attachment; filename="{slug}.mp4"` (slug do TD-08, não o título). O arquivo original não é servido nesta fase. _Rationale:_ 1 h limita a janela de compartilhamento de uma URL vazada, e a regra "re-request on 403" já prevista na Recommendation cobre a reprodução longa. O slug é ASCII seguro para o header, e o `playback.mp4` é o único arquivo garantidamente reproduzível.
- 2026-12-01 — Nomeia a variável de ambiente da validade das URLs de entrega (item (1) da revisão anterior): **`DELIVERY_URL_TTL_SECONDS`**, inteiro positivo em segundos, padrão **`3600`**, validada no schema Joi do `ConfigModule` como as demais chaves (phase-01-configuracao-base). O mesmo valor vale para as URLs de streaming e de download e é passado como `expiresIn` ao `getSignedUrl`. _Rationale:_ a revisão anterior fixou só "configurável por env, padrão 3600". Sem um nome, o plan-build não conseguia amarrar a chave ao config, ao `.env.example` e aos testes.
- 2026-12-01 — Fixa rotas, formato e erro de "não encontrado" da entrega (PB-1, PB-2, PB-3): `GET /videos/:slug/playback` e `GET /videos/:slug/download` (slug de TD-08, nunca o UUID) respondem `200` `{ url, expiresAt }`, com `expiresAt` calculado a partir de `DELIVERY_URL_TTL_SECONDS`. O 404 da matriz de acesso (revisão AMB-2: vídeo inexistente ou de outro canal) usa o código de domínio **`VIDEO_NOT_FOUND`** (envelope de phase-02-auth/TD-07), o mesmo em todas as rotas de vídeo (TD-02, TD-11, TD-12). _Rationale:_ as revisões anteriores fixavam só o status 404 e o mecanismo da URL; um código único para inexistente e de outro canal não revela a existência de vídeos alheios.
- 2026-12-01 — Aplica o throttling das rotas de vídeo (P-2; regra na revisão P-2 de TD-02): `GET /videos/:slug/playback` e `GET /videos/:slug/download` ficam sob o **`@Throttle` de 120 req/60 s** do `VideosController`; o guard global de phase-02-auth não muda. _Rationale:_ a entrega está no mesmo controller e o player pode pedir nova URL ao expirar; o limite de 10 req/60 s seria apertado demais.

### phase-03-videos/TD-11

**Recommendation:** "rascunho" in the plan is a *publication* concept, while processing/ready/error is a *file* concept. Separating them now costs one extra column and prevents phase 04 from rewriting this phase's contract. Transitions: `awaiting_upload` (row created at initiate, TD-02) → `uploaded` (complete called, job enqueued) → `processing` (worker picks up) → `ready` | `failed` (see TD-12).
**Libraries:** —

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

### phase-03-videos/TD-12

**Recommendation:** it separates "the world hiccupped" (retry) from "the file is bad" (fail now, tell the user), never forces a 10GB re-upload for a transient fault, and keeps storage clean of abandoned multipart parts. Suggested numbers: 3 attempts with exponential backoff starting at 30s, a lifecycle abort after 2 days, and a stale-draft cleanup after 7 days. These are tunable and can be adjusted later as a revision.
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

### phase-03-videos/TD-13

**Recommendation:** every gate is placed at the earliest point where its information exists: honest mistakes stop at initiate with zero bytes moved, lying clients stop synchronously at complete before consuming a queue slot, and ffprobe catches whatever a signature cannot (audio-only, corrupt, zero-length). Contract values: **containers** MP4/M4V/MOV (ISO-BMFF) and WebM/MKV (Matroska); **declared MIME** `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` with extensions `.mp4 .m4v .mov .webm .mkv`; **size** `1 ≤ size ≤ 10 GiB` (10,737,418,240 bytes) declared at initiate and re-checked with `HeadObject` at complete (already in TD-02); **ffprobe acceptance** = `format_name` ∈ {`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`} AND ≥1 video stream AND `duration > 0`. Codecs are **not** restricted here, because TD-09 normalizes any decodable codec. Content rejections (at complete or in the worker) are permanent: delete the object, `processing_status = failed` with a user-safe error code, no retry and no reprocess, which is a scoped exception to TD-12's "keep the original" rule (reprocessing cannot fix a non-video). Option A is a legitimate simplification if you accept async-only rejection.
**Libraries:** —

**Revisions:**
- 2026-12-01 — Fixa a relação entre assinatura e MIME declarado: a assinatura do container verificada nos primeiros 4 KB no complete precisa corresponder a **qualquer um dos formatos permitidos** (ISO-BMFF ou Matroska/WebM); **não** precisa coincidir com o `contentType` declarado no initiate. Assinatura fora da allowlist → 422 `INVALID_CONTENT` (sem mudança). _Rationale:_ navegadores e SOs rotulam MIME de forma inconsistente (`.mkv`/`.webm`, `.mov`/`.mp4` compartilham containers); exigir correspondência exata rejeitaria uploads válidos sem ganho de segurança, já que o ffprobe é a autoridade final.
- 2026-12-01 — Fixa a relação entre extensão e MIME no initiate (PB-10): a extensão do `fileName` **não precisa corresponder** ao `contentType`. Cada um é validado só contra a própria allowlist: extensões `.mp4`, `.mov`, `.webm`, `.mkv`; tipos `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`. _Rationale:_ pelo mesmo motivo da revisão anterior (navegadores e SOs rotulam de forma inconsistente e containers são compartilhados), cruzar os dois rejeitaria uploads válidos; assinatura e ffprobe continuam sendo os portões de conteúdo.
- 2026-12-01 — Fixa a classificação da falha do ffprobe (PB-14): se o `HeadObject` do original **funcionou** e o ffprobe sai com código **diferente de zero** ou **sem JSON válido**, a falha é **permanente**, com `processing_error_code = UNSUPPORTED_FORMAT` (arquivo corrompido ou truncado, como a fixture `truncated.mp4` de TD-14), sem retry. Falha no `HeadObject`, erro de rede ou de storage é **transitória** e entra no retry de TD-12. _Rationale:_ o `HeadObject` antes do probe separa "o storage está acessível e o objeto existe" de "o arquivo não é um vídeo legível", então uma saída inválida do ffprobe com o objeto acessível aponta para o conteúdo e não para a infraestrutura.
- 2026-12-01 — Confirma a remoção do `.m4v` da allowlist de extensões (IC-7): a allowlist de extensões do `fileName` no initiate fica **`.mp4`, `.mov`, `.webm`, `.mkv`** (quatro), como na revisão PB-10, e substitui a lista de cinco extensões (`.mp4 .m4v .mov .webm .mkv`) da Recommendation. A allowlist de tipos continua a do Decision — `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` —, **sem `video/x-m4v`**. A família ISO-BMFF continua aceita na assinatura do complete e no ffprobe (`mov,mp4,m4a,3gp,3g2,mj2`); só a extensão `.m4v` declarada deixa de passar no initiate. _Rationale:_ allowlist restringida por política — manter `.m4v` exigiria também aceitar `video/x-m4v` (rótulo que navegadores e SOs dão a esses arquivos), ampliando o contrato Cross-layer sem necessidade; um `.m4v` renomeado para `.mp4` passa nos portões de conteúdo normalmente.
- 2026-12-01 — Fixa a regra de bytes da assinatura do container (P-4), nos primeiros 4 KB lidos no complete: **Matroska/WebM** = EBML `1A 45 DF A3` no offset 0; **ISO-BMFF (MP4/MOV)** = tipo de caixa `ftyp` no offset 4; **QuickTime legado sem `ftyp`** = tipo de caixa `moov`, `mdat`, `wide`, `free` ou `skip` no offset 4. Qualquer outra coisa → `INVALID_CONTENT`. _Rationale:_ a Decision dizia só "container signature check"; MOVs antigos não têm `ftyp` e seriam rejeitados por engano se a regra checasse só ISO-BMFF moderno. O ffprobe no worker continua sendo a autoridade final.

### phase-03-videos/TD-14

**Recommendation:** it is the only option that tests the contracts this phase actually introduces, and it extends the testing philosophy the project already follows for Postgres and Mailpit. Concrete policy: **(1) ffmpeg in the dev/test image** — add the distro `ffmpeg` package to `Dockerfile.dev` (dev-only; the production API image stays ffmpeg-free per TD-06), so a single `npm test` / `npm run test:e2e` runs the whole suite in one container. **(2) Fixtures** — committed under `nestjs-project/test/fixtures/video/`, generated once by a committed script using ffmpeg's synthetic sources (`testsrc2` + `sine`, 2 s, 320×180) so they are reproducible and license-free, total < 1 MB: `h264-aac.mp4` (non-faststart, remux path), `vp9-opus.webm` (transcode path), `audio-only.m4a` (passes the signature sniff, fails ffprobe), `image.jpg` (the "probes as video" trap), `not-video.pdf` (fails the signature sniff), `truncated.mp4` (corrupt). Committed instead of generated at test time, so outputs do not drift with the ffmpeg version and the suite does not pay the generation cost. Assertions use tolerant checks (duration ±0.1 s, width/height exact, thumbnail is a decodable JPEG) instead of byte hashes. **(3) Isolation** — a test-only bucket (e.g. `S3_BUCKET=streamtube-media-test`) created in setup and keys removed per suite; a unique BullMQ `prefix` per test run plus `queue.obliterate({ force: true })` in `beforeEach`; Postgres keeps `cleanAllTables`. **(4) No 10GB test** — "≤ 10 GiB" is covered by DTO/`HeadObject` boundary tests and a single-part upload (S3 allows the last/only part to be below 5 MiB). The full-pipeline E2E is limited to one happy path and one TD-13 rejection, to keep wall-clock low. **Follow-up (separate task, not part of this TD):** update `testing-guide-nestjs-project` (`references/external-systems.md` Object Storage → MinIO; `artifacts/future-types.md` → this recipe) once TD-14 is decided.
**Libraries:** —

**Revisions:**
- 2026-12-01 — Fixa como os testes dentro do container exercitam URLs pré-assinadas (IC-1): as URLs continuam assinadas para `S3_PUBLIC_ENDPOINT` (TD-04 inalterado — o split interno/público não é colapsado no ambiente de teste). Nos testes de integração/e2e, um helper de teste envia a requisição pré-assinada para o endpoint interno (`S3_ENDPOINT`, nome do serviço no Compose, ex.: `http://minio:9000`) **preservando o header `Host` original** da URL assinada — o mesmo que um proxy reverso faria. Como a assinatura SigV4 cobre o header `Host` e não o endereço de rede, o MinIO valida a assinatura normalmente. Esse helper é usado pelas provas e2e do upload direto ao MinIO (revisão AMB-5 de TD-02) e do `Range` → `206 Partial Content` (revisão AMB-2 de TD-10). Sem `/etc/hosts`, sem alias de rede e sem igualar os dois endpoints. _Rationale:_ mantém o split de TD-04 exercitado de verdade nos testes, em vez de cobri-lo só por teste unitário.
- 2026-12-01 — Adia a atualização do skill de testes (PB-9): a atualização do `testing-guide-nestjs-project` (`references/external-systems.md` → MinIO; `artifacts/future-types.md` → receita desta TD), prevista no "Follow-up" da Recommendation, fica **fora do escopo desta fase** e vira tarefa separada de backlog. _Rationale:_ é documentação do skill, sem efeito no código desta fase.
- 2026-12-01 — Fixa a imagem do worker nos testes (PB-11; detalhes na revisão PB-11 de TD-06): o worker no Compose usa a imagem do `Dockerfile.dev`, que já ganha ffmpeg por esta TD, com o comando do entrypoint do worker. Os Dockerfiles de produção viram tarefa separada. _Rationale:_ mantém um único ambiente com ffmpeg para testes e worker local nesta fase.

### phase-03-videos/TD-15

**Recommendation:** it is the only option that gives the 10 GiB output a known, visible home and cleans it up even when the process is killed, while reusing the part size of TD-02 and leaving the multipart mechanics to the official library instead of rewriting them. Write order inside the job: generate thumbnail and `playback.mp4` in the scratch dir → upload both to the TD-03 keys (deterministic keys, overwritten on retry) with `ContentType` `image/jpeg` / `video/mp4` so TD-10's presigned GET serves the right type → only then the conditional status transition to `ready` (TD-11/TD-12). Check that TD-12's lifecycle rule covers the `videos/` prefix, so it also catches an output upload cut off mid-way. Option B is worth it only if profiling shows `Upload`'s buffering (≈ 256 MiB per job) to be a problem. Option C is acceptable only as a dev shortcut.
**Libraries:** @aws-sdk/lib-storage, @aws-sdk/client-s3

**Revisions:**
- 2026-12-01 — Fixa o comportamento do worker para job "fantasma" ou de tentativa antiga (AMB-14), opção (b), em conjunto com a revisão AMB-14 de TD-12 (`processing_attempt`, job com `n` e `jobId` `{videoId}-{n}`, que substitui o `jobId = videoId` citado na Option A): (1) **guarda no início** — antes de limpar o diretório de scratch ou tocar no storage, o worker relê o vídeo; se ele **não estiver em `processing`** ou se **`processing_attempt` ≠ `n` do job**, o worker registra em log e **encerra o job com sucesso sem escrever nada** (sem transição, sem upload, sem retry). (2) **transições finais condicionais** — `processing → ready` e `processing → failed` só se aplicam com `processing_status = 'processing' AND processing_attempt = n`; se o update afetar 0 linhas, o resultado é descartado e apenas registrado em log (o job termina sem erro, sem retry do BullMQ). _Rationale:_ sem essa regra, um job fantasma deixado por um timeout de enqueue (revisões AMB-13/IC-4 de TD-01) gastaria um transcode de até 10 GiB num vídeo que já não está em `processing` e depois lançaria erro (retries inúteis do BullMQ) ou tentaria uma transição proibida por TD-11. Amarrar o job à tentativa também impede que o fantasma e o job do reprocessamento seguinte concluam o mesmo vídeo.
- 2026-12-01 — Fixa a identidade do diretório de scratch por job (AMB-15), substituindo o `{videoId}/` do Decision: o diretório temporário de cada job é nomeado pelo **ID do job** — `{videoId}-{n}/` sob `WORKER_SCRATCH_DIR` (mesmo `jobId` da revisão AMB-14 de TD-12) —, criado no início do job (depois da guarda de início da revisão AMB-14 desta TD) e removido em `finally`; o boot continua limpando o volume de scratch inteiro. Assim um job fantasma `n` e o job de reprocessamento `n + 1` do mesmo vídeo nunca compartilham arquivos. Para jobs "stalled": o ffmpeg/ffprobe roda via `execFile` assíncrono (TD-07), então o event loop do worker não fica bloqueado e o BullMQ renova o lock do job automaticamente (`lockRenewTime` = metade do `lockDuration`) durante transcodes longos. O worker usa o `lockDuration` padrão (30 s) com `maxStalledCount: 1` (padrão do BullMQ, explicitado na configuração), de modo que só um worker que morreu de fato faz o job ser reentregue; a checagem de tentativa da AMB-14 e o diretório por job evitam escrita cruzada. O worker registra em log o evento `stalled`. _Rationale:_ com `{videoId}/`, o job `n + 1` apagaria e sobrescreveria os arquivos em andamento do job `n` (dois ffmpeg escrevendo o mesmo `playback.mp4`), e o job sobrevivente poderia subir uma saída corrompida e marcar `ready`. A documentação do BullMQ (Context7 `/taskforcesh/bullmq`, "Important Notes" e `WorkerOptions`) liga o reprocessamento duplo a perda de lock por event loop bloqueado ou processo morto; com o processamento em processo filho assíncrono, só o segundo caso se aplica.
- 2026-12-01 — Fixa o caminho de scratch no ambiente local (PB-8): **`WORKER_SCRATCH_DIR=/var/lib/streamtube/scratch`**, montado num **volume próprio do container do worker** no `compose.yaml` (não compartilhado com a API). _Rationale:_ o plan-build não tinha valor fixado para a chave; o volume dedicado é o que esta TD já exige.

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger

**Revisions:**
- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: {...` _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function... _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options... _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

| Capability | Status | Rationale | Covering TDs |
|------------|--------|-----------|--------------|
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance (UI de upload) | deferred | deferred_to_next_phase — fase 03 é somente backend (`nestjs-project`), AMB-1 (a); a UI no `next-frontend` fica para uma fase futura e consome o contrato definido pelos TDs Cross-layer. O backend é verificado por testes de API/E2E. | phase-03-videos/TD-02, phase-03-videos/TD-13 |
| Reprodução via streaming (sem necessidade de download completo) (player) | deferred | deferred_to_next_phase — fase 03 é somente backend (`nestjs-project`), AMB-1 (a); a UI no `next-frontend` fica para uma fase futura e consome o contrato definido pelos TDs Cross-layer. O backend é verificado por testes de API/E2E. | phase-03-videos/TD-09, phase-03-videos/TD-10 |
| Download do vídeo pelo usuário (botão de download) | deferred | deferred_to_next_phase — fase 03 é somente backend (`nestjs-project`), AMB-1 (a); a UI no `next-frontend` fica para uma fase futura e consome o contrato definido pelos TDs Cross-layer. O backend é verificado por testes de API/E2E. | phase-03-videos/TD-10 |

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |
