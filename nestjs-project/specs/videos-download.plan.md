---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.20
target_file: test/videos-download.e2e-spec.ts
---

# GET /videos/:slug/download (URL de download) Test Plan

## Application Overview

`GET /videos/:slug/download` entrega ao dono uma URL pré-assinada que baixa o `playback.mp4` normalizado como anexo nomeado pelo slug (`ResponseContentDisposition: attachment; filename="{slug}.mp4"`); o original não é servido nesta fase. Mesmo DTO `{ url, expiresAt }` do playback. Só vale em `ready` (fora dele → `409` `VIDEO_NOT_READY`); vídeo de outro canal → `404`.

## Test Scenarios

### 1. GET /videos/:slug/download (SI-03.20)

**Setup:** `beforeAll`: `Test.createTestingModule({ imports: [AppModule] }).compile()` com a configuração global de `main.ts` reproduzida explicitamente (pipes e filtros); bucket só de teste via `src/test/storage.ts` e `prefix` BullMQ único via `src/test/queue.ts`. `beforeEach`: `cleanAllTables`, remoção das chaves do bucket de teste e `queue.obliterate({ force: true })`; usuário dono autenticado (Bearer `access_token`) e, quando o cenário pede, um segundo usuário autenticado de outro canal. `afterAll`: `app.close()`.
Vídeo `ready` preparado com `playback_key` apontando para um `playback.mp4` presente no bucket de teste.

#### 1.1. download-ready-retorna-url-e-expiresat

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Com um vídeo do dono em `ready`, chamar GET /videos/:slug/download
    - expect: status `200` com `url` e `expiresAt`

#### 1.2. url-de-download-entrega-anexo-nomeado-pelo-slug

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Obter a `url` via GET /videos/:slug/download
  2. Enviar `GET` na `url` pelo helper de `Host` preservado
    - expect: o corpo é o `playback.mp4`
    - expect: `Content-Disposition: attachment; filename="{slug}.mp4"`

#### 1.3. download-fora-de-ready-retorna-409

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Para o vídeo do dono em `draft`, `processing` e `failed`, chamar GET /videos/:slug/download
    - expect: status `409` com `error: "VIDEO_NOT_READY"`

#### 1.4. download-de-outro-canal-retorna-404

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-02T00:06:22Z

**Steps:**
  1. Com um vídeo `ready` do dono, chamar GET /videos/:slug/download com o Bearer do usuário de outro canal
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
