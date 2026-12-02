---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.14
target_file: test/videos-upload-parts.e2e-spec.ts
---

# GET /videos/:slug/upload/parts Test Plan

## Application Overview

`GET /videos/:slug/upload/parts` lista as partes já gravadas no storage (todas as páginas de `ListParts` agregadas) para o cliente retomar o upload sem estado local. Só vale em `draft`. Quando o storage responde `NoSuchUpload`, a regra IC-6 relê o vídeo e decide entre `409` `VIDEO_NOT_IN_UPLOAD` (fora de `draft`, ou objeto original já presente por um complete concorrente) e `410` `UPLOAD_EXPIRED` (objeto ausente, vídeo continua `draft`). Falha de storage → `503` com estado inalterado.

## Test Scenarios

### 1. GET /videos/:slug/upload/parts (SI-03.14)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.

#### 1.1. lista-partes-enviadas-direto-ao-storage

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Criar um vídeo `draft` via POST /videos, obter URLs via POST /videos/:slug/upload/part-urls e enviar as partes 1 e 2 direto ao storage pelo helper de `Host` preservado
    - expect: os `PUT` das partes são aceitos pelo storage
  2. GET /videos/:slug/upload/parts com o Bearer do dono
    - expect: status `200`
    - expect: `parts` contém as partes 1 e 2, cada uma com `partNumber`, `etag` e `sizeBytes`

#### 1.2. fora-de-draft-retorna-409

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo do dono em `processing`, chamar GET /videos/:slug/upload/parts
    - expect: status `409` com `error: "VIDEO_NOT_IN_UPLOAD"`
  2. Repetir com o vídeo em `ready`
    - expect: status `409` com `error: "VIDEO_NOT_IN_UPLOAD"`
  3. Repetir com o vídeo em `failed`
    - expect: status `409` com `error: "VIDEO_NOT_IN_UPLOAD"`

#### 1.3. multipart-abortado-retorna-410

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Criar um vídeo `draft` e abortar o multipart dele direto no storage
  2. GET /videos/:slug/upload/parts
    - expect: status `410` com `error: "UPLOAD_EXPIRED"`
    - expect: o vídeo continua `draft` no banco

#### 1.4. multipart-ja-concluido-retorna-409

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Criar um vídeo `draft`, enviar as partes e concluir o multipart direto no storage (objeto original presente), sem chamar o complete da API
  2. GET /videos/:slug/upload/parts
    - expect: status `409` com `error: "VIDEO_NOT_IN_UPLOAD"`

#### 1.5. storage-inalcancavel-retorna-503

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Criar um vídeo `draft` e, com o storage inalcançável, chamar GET /videos/:slug/upload/parts
    - expect: status `503` com `error: "STORAGE_UNAVAILABLE"`
    - expect: o vídeo continua `draft` no banco
