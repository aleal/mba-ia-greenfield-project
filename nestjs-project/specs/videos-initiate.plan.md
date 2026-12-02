---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.12
target_file: test/videos-initiate.e2e-spec.ts
---

# POST /videos (initiate) Test Plan

## Application Overview

`POST /videos` pré-cadastra o vídeo do usuário autenticado como `draft` no próprio canal e abre a sessão de upload multipart no storage, devolvendo o `VideoResponse` e os parâmetros da sessão (`partSizeBytes`, `totalParts`) sem nunca expor o `uploadId`. Nenhum byte do vídeo passa pela API; falha do storage responde `503` sem criar linha. É a primeira rota do `VideosController`, que carrega o `@Throttle` de 120 req/60 s compartilhado por todas as rotas `/videos`.

## Test Scenarios

### 1. POST /videos (SI-03.12)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.

#### 1.1. initiate-cria-draft-e-sessao-multipart

**Covers AC:** #1, #5
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. POST /videos com `{ title: "Meu vídeo", fileName: "a.mp4", contentType: "video/mp4", sizeBytes: 134217729 }` e Bearer do dono
    - expect: status `201`
    - expect: `video.processingStatus` = `"draft"` e `video.slug` com 11 caracteres
    - expect: `upload` = `{ partSizeBytes: 67108864, totalParts: 3 }`
    - expect: nenhuma chave `uploadId` em nenhum ponto do corpo
  2. Consultar a linha do vídeo no banco
    - expect: `processing_status = draft`, `declared_size_bytes = 134217729`, `size_bytes` nulo e `original_key = videos/{id}/original`
    - expect: `upload_id` corresponde a um multipart aberto no bucket de teste

#### 1.2. initiate-limites-de-sizebytes

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. POST /videos com corpo válido e `sizeBytes: 10737418241`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  2. POST /videos com corpo válido e `sizeBytes: 0`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  3. POST /videos com corpo válido e `sizeBytes: 10737418240`
    - expect: status `201`

#### 1.3. initiate-rejeita-tipo-extensao-e-titulo-invalidos

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. POST /videos com corpo válido e `contentType: "video/x-m4v"`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  2. POST /videos com corpo válido e `fileName: "a.m4v"`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  3. POST /videos com corpo válido e `title` de 101 caracteres
    - expect: status `400` com `error: "VALIDATION_ERROR"`

#### 1.4. initiate-extensao-e-tipo-independentes

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. POST /videos com `fileName: "a.mov"` e `contentType: "video/mp4"` (demais campos válidos)
    - expect: status `201`

#### 1.5. initiate-storage-inalcancavel

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com o storage inalcançável, POST /videos com corpo válido
    - expect: status `503` com `error: "STORAGE_UNAVAILABLE"`
    - expect: nenhuma linha criada na tabela `videos`

#### 1.6. initiate-sem-token

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. POST /videos com corpo válido e sem header `Authorization`
    - expect: status `401`

#### 1.7. rotas-videos-throttle-120-por-60s

**Covers AC:** #8
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Enviar 11 requisições seguidas às rotas `/videos` com o Bearer do dono
    - expect: nenhuma delas recebe `429`
  2. Completar 120 requisições às rotas `/videos` dentro de 60 s e enviar a 121ª
    - expect: a 121ª requisição recebe `429`
