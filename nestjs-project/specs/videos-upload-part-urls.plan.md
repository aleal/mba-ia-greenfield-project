---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.15
target_file: test/videos-upload-part-urls.e2e-spec.ts
---

# POST /videos/:slug/upload/part-urls Test Plan

## Application Overview

`POST /videos/:slug/upload/part-urls` emite URLs pré-assinadas de `UploadPart` com o presigner público (`S3_PUBLIC_ENDPOINT`), para o cliente enviar os bytes direto ao storage sem passar pela API. Antes de assinar, valida `partNumbers` (1–100 itens, únicos, cada um em `1..totalParts`) e confere com `ListParts` que o upload ainda está vivo, aplicando a regra IC-6 em `NoSuchUpload`. Só vale em `draft`.

## Test Scenarios

### 1. POST /videos/:slug/upload/part-urls (SI-03.15)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.

#### 1.1. emite-urls-com-expiresat

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Criar um vídeo `draft` com `totalParts >= 2` e chamar POST /videos/:slug/upload/part-urls com `{ partNumbers: [1, 2] }`
    - expect: status `200` com `parts` contendo duas entradas `{ partNumber, url }` (partes 1 e 2)
    - expect: `expiresAt` = momento da requisição + `UPLOAD_PART_URL_TTL_SECONDS`

#### 1.2. put-na-url-grava-parte-sem-passar-pela-api

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Obter a URL da parte 1 via POST /videos/:slug/upload/part-urls
  2. Enviar `PUT` com os bytes da parte nessa URL pelo helper de `Host` preservado (direto ao storage, nenhuma requisição à API carrega os bytes)
    - expect: o storage aceita o `PUT`
  3. GET /videos/:slug/upload/parts
    - expect: a parte 1 aparece em `parts`

#### 1.3. partnumbers-invalidos-retornam-400

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. POST /videos/:slug/upload/part-urls com 101 itens em `partNumbers`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  2. POST com números repetidos em `partNumbers`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  3. POST com `partNumbers` contendo `0`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  4. POST com um número acima de `totalParts` do vídeo
    - expect: status `400` com `error: "VALIDATION_ERROR"`

#### 1.4. multipart-abortado-retorna-410-sem-urls

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Criar um vídeo `draft` e abortar o multipart dele direto no storage
  2. POST /videos/:slug/upload/part-urls com `{ partNumbers: [1] }`
    - expect: status `410` com `error: "UPLOAD_EXPIRED"`
    - expect: nenhuma URL no corpo da resposta

#### 1.5. fora-de-draft-retorna-409

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo do dono fora de `draft`, chamar POST /videos/:slug/upload/part-urls com `{ partNumbers: [1] }`
    - expect: status `409` com `error: "VIDEO_NOT_IN_UPLOAD"`
