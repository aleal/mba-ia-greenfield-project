---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.18
target_file: test/videos-reprocess.e2e-spec.ts
---

# POST /videos/:slug/reprocess Test Plan

## Application Overview

`POST /videos/:slug/reprocess` reenfileira um vídeo do dono que falhou por erro transitório (`failed` + `PROCESSING_ERROR`, o único código reprocessável). O update condicional leva o vídeo a `processing`, limpa `processingErrorCode` e incrementa `processing_attempt`, e o job recebe um `jobId` novo `{videoId}-{n}`. Qualquer outro estado — inclusive o perdedor de uma chamada concorrente — responde `409` `VIDEO_NOT_REPROCESSABLE`. Falha de enqueue devolve o vídeo a `failed` + `PROCESSING_ERROR` (sem reverter o contador) e responde `503`.

## Test Scenarios

### 1. POST /videos/:slug/reprocess (SI-03.18)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.

#### 1.1. reprocess-elegivel-retorna-202-e-enfileira-tentativa-2

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo do dono em `failed`, `processing_error_code = PROCESSING_ERROR` e `processing_attempt = 1`, chamar POST /videos/:slug/reprocess
    - expect: status `202` com `processingStatus: "processing"` e sem `processingErrorCode`
    - expect: a fila `video-processing` contém o job `{videoId}-2`

#### 1.2. reprocess-inelegivel-retorna-409-sem-alterar

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Para cada estado inelegível do vídeo do dono — `draft`, `processing`, `ready`, e `failed` com `INVALID_CONTENT`, `INVALID_SIZE`, `UNSUPPORTED_FORMAT` e `NO_VIDEO_STREAM` — chamar POST /videos/:slug/reprocess
    - expect: status `409` com `error: "VIDEO_NOT_REPROCESSABLE"`
    - expect: a linha do vídeo no banco não muda

#### 1.3. reprocess-concorrente-um-vence

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo do dono em `failed` + `PROCESSING_ERROR`, disparar dois POST /videos/:slug/reprocess em paralelo
    - expect: uma resposta `202` e a outra `409` com `error: "VIDEO_NOT_REPROCESSABLE"`

#### 1.4. redis-fora-do-ar-retorna-503-e-continua-reprocessavel

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo do dono em `failed` + `PROCESSING_ERROR` (`processing_attempt = n`) e o Redis fora do ar, chamar POST /videos/:slug/reprocess
    - expect: status `503` com `error: "QUEUE_UNAVAILABLE"`
    - expect: o vídeo volta a `failed` com `processing_error_code = PROCESSING_ERROR` e `processing_attempt = n + 1` (a compensação não reverte o contador; a chamada que falhou já consumiu `n + 1`)
  2. Com o Redis de volta, chamar POST /videos/:slug/reprocess de novo
    - expect: status `202`
    - expect: a fila contém o job `{videoId}-{n + 2}`

#### 1.5. reprocess-de-outro-canal-retorna-404

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo do dono em `failed` + `PROCESSING_ERROR`, chamar POST /videos/:slug/reprocess com o Bearer do usuário de outro canal
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
