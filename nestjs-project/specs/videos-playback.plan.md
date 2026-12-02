---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.19
target_file: test/videos-playback.e2e-spec.ts
---

# GET /videos/:slug/playback (URL de streaming) Test Plan

## Application Overview

`GET /videos/:slug/playback` entrega ao dono uma URL pré-assinada curta (presigner público, `DELIVERY_URL_TTL_SECONDS`) do `playback.mp4` normalizado; o storage serve essa URL com suporte a `Range`, permitindo streaming sem download completo. Só vale em `ready` (fora dele → `409` `VIDEO_NOT_READY`); vídeo de outro canal → `404`.

## Test Scenarios

### 1. GET /videos/:slug/playback (SI-03.19)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.
Vídeo `ready` preparado com `playback_key` apontando para um `playback.mp4` presente no bucket de teste.

#### 1.1. playback-ready-retorna-url-e-expiresat

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo do dono em `ready`, chamar GET /videos/:slug/playback
    - expect: status `200` com `url`
    - expect: `expiresAt` = momento da requisição + `DELIVERY_URL_TTL_SECONDS`

#### 1.2. url-de-playback-aceita-range

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Obter a `url` via GET /videos/:slug/playback
  2. Enviar `GET` na `url` com `Range: bytes=0-1023` pelo helper de `Host` preservado
    - expect: status `206 Partial Content`
    - expect: `Content-Type: video/mp4`

#### 1.3. playback-fora-de-ready-retorna-409

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Para o vídeo do dono em `draft`, `processing` e `failed`, chamar GET /videos/:slug/playback
    - expect: status `409` com `error: "VIDEO_NOT_READY"`

#### 1.4. playback-de-outro-canal-retorna-404

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T00:39:56Z

**Steps:**
  1. Com um vídeo `ready` do dono, chamar GET /videos/:slug/playback com o Bearer do usuário de outro canal
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
