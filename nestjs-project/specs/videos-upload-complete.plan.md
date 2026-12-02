---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.17
target_file: test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/:slug/upload/complete Test Plan

## Application Overview

`POST /videos/:slug/upload/complete` fecha o upload na ordem fixa do TD-02: `CompleteMultipartUpload` (ou caminho retomado) → `HeadObject` (tamanho) → assinatura dos primeiros 4 KB → update condicional → `add` do job. No aceite, o vídeo vai `draft → processing` e o job `{videoId}-{n}` entra na fila `video-processing` (`202`). Na rejeição, o vídeo vai para `failed` com `INVALID_SIZE`/`INVALID_CONTENT`, o original é apagado best-effort e a resposta é `422`. Se o S3 recusar o `parts[]` no `CompleteMultipartUpload` (`InvalidPart` / `InvalidPartOrder` / `EntityTooSmall` — parte que não é a última com menos de 5 MiB), a resposta é `400` `INVALID_UPLOAD_PARTS` e o vídeo continua `draft`. O perdedor de um update concorrente recebe `409`; falha de enqueue aplica compensação (`failed` + `PROCESSING_ERROR`) e responde `503` `QUEUE_UNAVAILABLE`.

## Test Scenarios

### 1. POST /videos/:slug/upload/complete (SI-03.17)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.
Fixtures de mídia em `test/fixtures/video/` (`h264-aac.mp4`, `not-video.pdf`), enviadas como parte única direto ao storage pelo helper de `Host` preservado.

#### 1.1. complete-valido-retorna-202-e-enfileira-job

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Initiate com `sizeBytes` igual ao tamanho de `h264-aac.mp4`, obter a URL da parte 1 e enviar o arquivo direto ao storage
  2. POST /videos/:slug/upload/complete com `{ parts: [{ partNumber: 1, etag }] }`
    - expect: status `202` com `processingStatus: "processing"`
    - expect: a fila `video-processing` contém o job `{videoId}-1` com payload `{ videoId, attempt: 1 }`

#### 1.2. conteudo-fora-da-allowlist-retorna-422-invalid-content

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Initiate com `sizeBytes` igual ao tamanho de `not-video.pdf` e enviar o arquivo como parte 1 direto ao storage
  2. POST /videos/:slug/upload/complete com a parte enviada
    - expect: status `422` com `error: "INVALID_CONTENT"`
    - expect: o vídeo fica `failed` com `processing_error_code = INVALID_CONTENT`
    - expect: o objeto original não existe mais no bucket
    - expect: a fila `video-processing` não tem job para o vídeo

#### 1.3. tamanho-diferente-do-declarado-retorna-422-invalid-size

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Initiate com `sizeBytes` diferente do tamanho real de `h264-aac.mp4` (mesmo `totalParts`) e enviar o arquivo como parte 1
  2. POST /videos/:slug/upload/complete com a parte enviada
    - expect: status `422` com `error: "INVALID_SIZE"`
    - expect: o vídeo fica `failed` com `processing_error_code = INVALID_SIZE`

#### 1.4. falha-no-delete-da-rejeicao-mantem-422

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Preparar um upload de `not-video.pdf` pronto para o complete, com o `DeleteObject` do original falhando
  2. POST /videos/:slug/upload/complete
    - expect: status `422` com `error: "INVALID_CONTENT"`
    - expect: o vídeo continua `failed` com `processing_error_code = INVALID_CONTENT`

#### 1.5. completes-concorrentes-um-vence

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Preparar um upload válido de `h264-aac.mp4` e disparar dois POST /videos/:slug/upload/complete em paralelo com o mesmo corpo
    - expect: uma resposta `202` e a outra `409` com `error: "VIDEO_NOT_IN_UPLOAD"`
    - expect: a fila `video-processing` contém um único job para o vídeo

#### 1.6. repetir-complete-apos-202-retorna-409

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Concluir um upload válido com `202`
  2. Repetir POST /videos/:slug/upload/complete com o mesmo corpo
    - expect: status `409` com `error: "VIDEO_NOT_IN_UPLOAD"`

#### 1.7. redis-fora-do-ar-retorna-503-com-compensacao

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Preparar um upload válido de `h264-aac.mp4` e, com o Redis fora do ar, chamar POST /videos/:slug/upload/complete
    - expect: status `503` com `error: "QUEUE_UNAVAILABLE"`
    - expect: a resposta chega em até `QUEUE_ENQUEUE_TIMEOUT_MS` mais a latência do storage
    - expect: o vídeo fica `failed` com `processing_error_code = PROCESSING_ERROR`
    - expect: o objeto original continua no bucket

#### 1.8. parts-vazio-retorna-400

**Covers AC:** #8
**Source:** auto
**Last sync:** 2026-12-02T18:13:22Z

**Steps:**
  1. Com um vídeo `draft` do dono, POST /videos/:slug/upload/complete com `{ parts: [] }`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
