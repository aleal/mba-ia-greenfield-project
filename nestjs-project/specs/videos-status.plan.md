---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.13
target_file: test/videos-status.e2e-spec.ts
---

# GET /videos/:slug (status do dono) Test Plan

## Application Overview

`GET /videos/:slug` entrega ao dono o `VideoResponse` do vídeo, com os campos que não se aplicam ao estado omitidos: `processingErrorCode` só em `failed`, metadados só em `ready` (`audioCodec`/`bitRate` podendo ser `null`). Vídeo inexistente ou de outro canal responde `404` `VIDEO_NOT_FOUND` com o mesmo corpo, para não revelar existência. A busca por posse criada aqui é reutilizada por todas as rotas `/videos/:slug`.

## Test Scenarios

### 1. GET /videos/:slug (SI-03.13)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.

#### 1.1. status-draft-omite-erro-e-metadados

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Criar um vídeo `draft` via POST /videos e chamar GET /videos/:slug com o Bearer do dono
    - expect: status `200` com `id`, `slug`, `title`, `processingStatus: "draft"`, `createdAt` e `updatedAt`
    - expect: corpo sem `processingErrorCode` e sem nenhum campo de metadados

#### 1.2. status-ready-sem-audio-retorna-audiocodec-null

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Com um vídeo do dono em `ready` sem stream de áudio no banco, chamar GET /videos/:slug
    - expect: status `200` com os metadados de `ready` presentes
    - expect: `audioCodec` = `null`

#### 1.3. status-failed-retorna-codigo-sem-metadados

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Com um vídeo do dono em `failed` no banco, chamar GET /videos/:slug
    - expect: status `200` com `processingErrorCode` presente
    - expect: nenhum campo de metadados no corpo

#### 1.4. status-outro-canal-igual-a-inexistente

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Com um vídeo do dono, chamar GET /videos/:slug com o Bearer do usuário de outro canal
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  2. Chamar GET /videos/:slug com um slug inexistente
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
    - expect: corpo idêntico ao do passo 1
