---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-22T23:19:45-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-22T23:22:14-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-22T23:19:45-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Deliver upload of files up to 10GB without passing them through the API, with the video registered as a draft from the start, automatic background extraction of duration, metadata and thumbnail, a unique URL per video, and streaming and download — running on real object storage, queue and worker containers.

_E2E tests are listed inline in each SI, as in phase 02; the optional `plan-test-specs` stage was not used._

---

## Step Implementations

### SI-03.1 — Preparar infraestrutura de storage e fila

**Description:** Add the object storage and queue containers and the libraries every other SI depends on.

**Technical actions:**

1. Install `@nestjs/bullmq@^11.0.5`, `bullmq@^5.81.6` (per `phase-03-videos/TD-01`), `@aws-sdk/client-s3@^3.1196.0` and `@aws-sdk/s3-request-presigner@^3.1196.0` (per `phase-03-videos/TD-02`)
2. Add `redis` to `compose.yaml` with append-only persistence, a named volume and a healthcheck (per `phase-03-videos/TD-01`)
3. Add `minio` to `compose.yaml` using the Chainguard image pinned by digest, a named volume and a healthcheck (per `phase-03-videos/TD-03`)
4. Add the one-shot `minio-init` service that creates the private bucket if it does not exist (per `phase-03-videos/TD-03`)
5. Install `ffmpeg` in `Dockerfile.dev` (per `phase-03-videos/TD-05`)

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` leaves `redis` and `minio` healthy and `minio-init` exited with code 0
- An unsigned `GET` on the bucket returns 403
- `ffmpeg -version` and `ffprobe -version` run inside the `nestjs-api` container

---

### SI-03.2 — Criar namespaces de configuração

**Description:** Expose storage, queue and video settings through typed, validated configuration.

**Technical actions:**

1. Create `src/config/storage.config.ts`, `src/config/queue.config.ts` and `src/config/video.config.ts` with `registerAs` (per `phase-01-configuracao-base/TD-03`)
2. Add the new variables to `src/config/env.validation.ts` and `.env.example`
3. Create `src/test/setup-env.ts`, loaded by both Jest configs, which gives tests their own queue prefix, a signing endpoint reachable inside Compose, and 5MiB parts

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: required storage credentials, part size bounds, defaults | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — variables name its services

**Acceptance criteria:**

- Starting without `S3_ACCESS_KEY` or `S3_SECRET_KEY` fails with a validation error naming the variable
- A part size below 5MiB is rejected at startup
- Jobs created by tests are never consumed by the worker container

---

### SI-03.3 — Criar entidade Video e migration

**Description:** Persist videos linked to a channel, with status, storage keys, metadata and the unique public id.

**Technical actions:**

1. Create `src/videos/entities/video.entity.ts` following the Data Model (per `phase-03-videos/TD-06`, `phase-03-videos/TD-08`)
2. Add the inverse `videos` relation to `Channel`
3. Generate the `CreateVideos` migration with the TypeORM CLI
4. Include the new table in `src/database/migrations.integration-spec.ts` and `cleanAllTables`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unique public id, default status, foreign key, bigint mapping | `src/videos/entities/video.entity.integration-spec.ts` |
| `CreateVideos` | Integration: apply and revert | `src/database/migrations.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Inserting a video without a status — the row is stored as `draft`
- Inserting a second video with the same public id — rejected by a unique violation
- Inserting a video for a channel that does not exist — rejected by a foreign key violation
- Reverting the migration removes the table and its enum type

---

### SI-03.4 — Implementar StorageService

**Description:** Isolate every S3 operation behind one service.

**Technical actions:**

1. Create `src/storage/storage.module.ts` with two S3 clients, internal and public (per `phase-03-videos/TD-03`)
2. Create `src/storage/storage.service.ts` with multipart creation, part listing and completion (per `phase-03-videos/TD-02`)
3. Add signing of part, read and download URLs with the public client, and of worker read URLs with the internal one (per `phase-03-videos/TD-07`, `phase-03-videos/TD-05`)
4. Add object upload and size lookup

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: multipart cycle, missing upload, range read, download disposition against MinIO | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilation, signing host | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1, SI-03.2

**Acceptance criteria:**

- Two parts sent through signed URLs and completed produce an object whose size is the sum of the parts
- A signed read URL called with `Range: bytes=0-99` returns 206 with 100 bytes
- A signed download URL returns `Content-Disposition: attachment` with the given filename
- Changing any signed parameter of a URL returns 403

---

### SI-03.5 — Pré-cadastrar vídeo como rascunho

**Description:** Create the draft and open the upload in one call.

**Technical actions:**

1. Add `findByUserId` to `ChannelsService`
2. Create `src/videos/public-id.util.ts` generating the 11-character id (per `phase-03-videos/TD-06`)
3. Add the exceptions of the Error Catalog in `src/videos/videos.exceptions.ts`
4. Create `src/videos/videos.service.ts` with draft creation: open the multipart upload, insert the row, retry on public id collision, abort the upload if the insert fails (per `phase-03-videos/TD-02`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generatePublicId` | Unit: length, alphabet | `src/videos/public-id.util.spec.ts` |
| `VideosService` | Unit: collision retry, compensation | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: draft persisted with an open upload | `src/videos/videos.service.integration-spec.ts` |
| `ChannelsService` | Integration: lookup by user | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.3, SI-03.4

**Acceptance criteria:**

- Creating a video stores a `draft` row linked to the channel of the authenticated user
- A public id collision is retried and the caller receives a video with a different id
- A failed insert leaves no open upload in storage

---

### SI-03.6 — Assinar partes e concluir upload

**Description:** Let the owner upload, resume and finish, then enqueue processing.

**Technical actions:**

1. Create `src/videos/video-processing.queue.ts` with the producer: job id equal to the video id, 3 attempts, exponential backoff, fail-fast connection (per `phase-03-videos/TD-01`, `phase-03-videos/TD-08`)
2. Add part URL signing, restricted to the owner and to `draft` videos (per `phase-03-videos/TD-02`)
3. Add the upload state query, listing the parts already stored
4. Add idempotent completion: check the stored parts, complete in storage, change `draft` to `processing`, enqueue (per `phase-03-videos/TD-08`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` | Unit: ownership, state and part range branches | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: completion, repeated completion, recovery after partial failure | `src/videos/videos.service.integration-spec.ts` |
| `VideoProcessingQueue` | Integration: payload, duplicate id, unavailable broker | `src/videos/video-processing.queue.integration-spec.ts` |

**Dependencies:** SI-03.5

**Acceptance criteria:**

- Completing with a missing part or a total size different from the declared one keeps the video in `draft`
- Completing twice results in a single job
- If the queue is unavailable, repeating the same request after it returns enqueues the job
- Another user cannot distinguish someone else's draft from a video that does not exist

---

### SI-03.7 — Expor endpoints de upload

**Description:** Publish the owner endpoints of the upload flow.

**Technical actions:**

1. Create `src/videos/dto/create-video.dto.ts` and `src/videos/dto/request-part-urls.dto.ts` (per `phase-02-auth/TD-06`)
2. Create the response DTOs in `src/videos/dto/video-response.dto.ts`
3. Create `src/videos/videos.controller.ts` with the four upload routes and their OpenAPI documentation
4. Create `src/videos/videos.module.ts` and register it in `AppModule` together with the queue connection

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosController` | E2E: draft, part URLs, resume, completion, validation, authentication, ownership | `test/videos.e2e-spec.ts` |
| `VideosModule` | Integration: compilation | `src/videos/videos.module.integration-spec.ts` |

**Dependencies:** SI-03.6

**Acceptance criteria:**

- `POST /videos` with valid data returns 201 with `status: "draft"` and the part plan
- `POST /videos` with `size_bytes` of 10737418241 returns 400 `VALIDATION_ERROR`
- `POST /videos` without a token returns 401
- `POST /videos/:publicId/upload/complete` with all parts stored returns 202 with `status: "processing"`
- `GET /videos/:publicId/upload` after an interruption lists the parts already stored

---

### SI-03.8 — Extrair metadados e thumbnail

**Description:** Read media information and one frame without downloading the file.

**Technical actions:**

1. Create `src/media/media.service.ts` running `ffprobe` and `ffmpeg` with an argument array, a timeout and an allowlist of container formats and protocols (per `phase-03-videos/TD-05`)
2. Parse duration, resolution, codecs, frame rate and bit rate
3. Capture a JPEG frame at 10% of the duration, at most 1280 pixels wide
4. Separate invalid media, which is permanent, from failures worth retrying

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `MediaService` | Integration: real clip, audio only, corrupted file, playlist, unreachable URL | `src/media/media.service.integration-spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- A 2-second 320x240 clip yields that duration and resolution, and a JPEG thumbnail
- A file without a video stream is reported as invalid media
- A playlist pointing to another address is rejected and that address receives no request
- An unreachable source is reported as a retryable failure

---

### SI-03.9 — Processar vídeos no worker

**Description:** Consume the queue in a separate container and record the result.

**Technical actions:**

1. Create `src/worker/video-processing.service.ts`: skip videos not in `processing`, extract, store the thumbnail, change to `ready` (per `phase-03-videos/TD-08`)
2. Create `src/worker/video.processor.ts`, turning invalid media into `UnrecoverableError` and recording `error` after the last failure (per `phase-03-videos/TD-08`)
3. Create `src/worker/worker.module.ts` and the `src/worker.ts` entrypoint with graceful shutdown (per `phase-03-videos/TD-04`)
4. Add the `video-worker` service to `compose.yaml`, starting with the stack (per `phase-03-videos/TD-04`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit: permanent and retryable failures, final attempt | `src/worker/video.processor.spec.ts` |
| `VideoProcessingService` | Integration: ready, repeated delivery | `src/worker/video-processing.service.integration-spec.ts` |
| `WorkerModule` | Integration: job consumed from Redis through to `ready` and `error` | `src/worker/worker.module.integration-spec.ts` |

**Dependencies:** SI-03.6, SI-03.8

**Acceptance criteria:**

- A valid uploaded video reaches `ready` with duration, metadata and a thumbnail stored
- A file that is not a video reaches `error` with `INVALID_MEDIA` after one attempt
- A job delivered again for a `ready` video changes nothing
- `docker compose up -d` leaves `video-worker` running and consuming

---

### SI-03.10 — Entregar streaming, download e thumbnail

**Description:** Serve ready videos to anyone holding the URL.

**Technical actions:**

1. Add to `VideosService` the public lookup restricted to `ready` videos and the signed URL for each delivery (per `phase-03-videos/TD-07`)
2. Add the public routes for details, stream, download and thumbnail to `VideosController`
3. Regenerate `openapi.json`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosController` | E2E: upload to playback with a real worker, 206, download, thumbnail, hidden states | `test/videos-delivery.e2e-spec.ts` |
| `openapi.json` | Integration: exported document | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.7, SI-03.9

**Acceptance criteria:**

- `GET /videos/:publicId/stream` without a token redirects, and following it with `Range: bytes=0-99` returns 206
- `GET /videos/:publicId/download` leads to an attachment with the original filename
- `GET /videos/:publicId/thumbnail` leads to an `image/jpeg`
- All public routes return 404 `VIDEO_NOT_FOUND` for a video that is not `ready`

---

### SI-03.11 — Atualizar documentação

**Description:** Make the AI documentation describe the code as delivered.

**Technical actions:**

1. Update `nestjs-project/CLAUDE.md` with services, videos module, endpoints, queue, worker and storage
2. Update the root `CLAUDE.md` and replace "TBD" in `docs/diagrams/software-arch.mermaid`
3. Update storage and queue sections of the testing guide (resolves IC-1 of `validation.md`)
4. Add the upload flow to `api.http`

**Tests:** _(empty — documentation)_

**Dependencies:** SI-03.10

**Acceptance criteria:**

- Every file, service and route cited in the documentation exists in the repository

---

## Technical Specifications

### Data Model

#### Video

Table `videos`.

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated |
| public_id | varchar(11) | unique, not null |
| channel_id | uuid | FK → `channels.id`, not null |
| title | varchar(100) | not null |
| status | enum `draft`, `processing`, `ready`, `error` | not null, default `draft` |
| original_filename | varchar(255) | not null |
| content_type | varchar(100) | not null |
| size_bytes | bigint | not null, mapped to number |
| part_size_bytes | integer | not null |
| storage_key | varchar(255) | not null |
| upload_id | text | nullable, hidden from default queries |
| thumbnail_key | varchar(255) | nullable |
| duration_seconds | double precision | nullable |
| metadata | jsonb | nullable |
| processing_error | varchar(50) | nullable |
| created_at | timestamp | default now() |
| updated_at | timestamp | default now() |

`metadata` holds `width`, `height`, `video_codec`, `audio_codec`, `frame_rate`, `bit_rate` and `format`.

**Relations:** `Channel` has many `Video` (one-to-many)
**Indexes:** unique on `public_id`; index on `channel_id`

**Status transitions:** `draft → processing` (completion), `processing → ready` (worker success), `processing → error` (last failure). No other transition exists in this phase.

### API Contracts

#### POST /videos (SI-03.7)

**Request headers:**
- Authorization: Bearer access token
- Content-Type: application/json

**Request body:**
- title: string, required — 1 to 100 characters
- filename: string, required — 1 to 255 characters
- content_type: string, required — must start with `video/`, max 100 characters
- size_bytes: integer, required — 1 to 10737418240

**Response 201:**
- public_id: string
- title: string
- status: `draft`
- upload: `{ part_size_bytes: integer, part_count: integer }`

**Error responses:**
- 400 VALIDATION_ERROR: when the body fails validation
- 401: when the token is missing or invalid
- 404 CHANNEL_NOT_FOUND: when the user has no channel

---

#### GET /videos/:publicId/upload (SI-03.7)

**Request headers:**
- Authorization: Bearer access token

**Response 200:**
- public_id: string
- status: string
- part_size_bytes: integer
- part_count: integer
- uploaded_parts: integer[] — empty when the upload is no longer open
- processing_error: string or null

**Error responses:**
- 401: when the token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another channel

---

#### POST /videos/:publicId/upload/part-urls (SI-03.7)

**Request headers:**
- Authorization: Bearer access token
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 to 100 unique values, each at least 1

**Response 200:**
- urls: `{ part_number: integer, url: string }[]` — each receives the part in a `PUT`
- expires_in: integer — seconds

**Error responses:**
- 400 VALIDATION_ERROR: when the body fails validation
- 400 INVALID_PART_NUMBER: when a number exceeds the part count
- 401: when the token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another channel
- 409 VIDEO_UPLOAD_NOT_OPEN: when the video is not a draft

---

#### POST /videos/:publicId/upload/complete (SI-03.7)

**Request headers:**
- Authorization: Bearer access token

**Response 202:**
- public_id: string
- status: `processing`

**Error responses:**
- 401: when the token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another channel
- 409 VIDEO_UPLOAD_INCOMPLETE: when parts are missing or the total size differs from the declared one
- 409 VIDEO_UPLOAD_NOT_OPEN: when the video is already `ready` or `error`
- 503 PROCESSING_QUEUE_UNAVAILABLE: when the job cannot be enqueued; the same request may be repeated

---

#### GET /videos/:publicId (SI-03.10)

**Response 200:**
- public_id, title, status: string
- duration_seconds: number
- size_bytes: integer
- width, height: integer
- channel: `{ name: string, nickname: string }`
- created_at: string (ISO 8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/stream (SI-03.10)

**Response 302:** `Location` with a signed storage URL that answers `Range` requests with 206.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/download (SI-03.10)

**Response 302:** `Location` with a signed storage URL that answers with `Content-Disposition: attachment` and the original filename.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/thumbnail (SI-03.10)

**Response 302:** `Location` with a signed storage URL of the JPEG image.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

### Authorization Matrix

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ | ✓ (own channel) | ✓ |
| GET /videos/:publicId/upload | ✗ | ✗ (404) | ✓ |
| POST /videos/:publicId/upload/part-urls | ✗ | ✗ (404) | ✓ |
| POST /videos/:publicId/upload/complete | ✗ | ✗ (404) | ✓ |
| GET /videos/:publicId | ✓ (`ready`) | ✓ (`ready`) | ✓ (`ready`) |
| GET /videos/:publicId/stream | ✓ (`ready`) | ✓ (`ready`) | ✓ (`ready`) |
| GET /videos/:publicId/download | ✓ (`ready`) | ✓ (`ready`) | ✓ (`ready`) |
| GET /videos/:publicId/thumbnail | ✓ (`ready`) | ✓ (`ready`) | ✓ (`ready`) |

### Error Catalog

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| CHANNEL_NOT_FOUND | 404 | Authenticated user has no channel |
| VIDEO_NOT_FOUND | 404 | Video missing, owned by someone else, or not `ready` on public routes |
| INVALID_PART_NUMBER | 400 | Part number above the part count |
| VIDEO_UPLOAD_NOT_OPEN | 409 | Upload operation on a video that left `draft` |
| VIDEO_UPLOAD_INCOMPLETE | 409 | Stored parts do not match the declared file |
| PROCESSING_QUEUE_UNAVAILABLE | 503 | Job could not be enqueued |

Values of `processing_error`, which is stored and not an HTTP error: `INVALID_MEDIA`, `PROCESSING_FAILED`.

### Events/Messages

#### process-video

Queue `video-processing`.

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessingQueue`, called by `VideosService` (per `phase-03-videos/TD-01`)
**Consumer:** `VideoProcessor`, in the `video-worker` container (per `phase-03-videos/TD-04`)
**Trigger:** upload completed and video committed as `processing`
**Delivery semantics:** at-least-once; job id equals the video id and the consumer ignores videos not in `processing` (per `phase-03-videos/TD-08`)
**Retry:** 3 attempts with exponential backoff starting at 5 seconds; invalid media is not retried

---

## Dependency Map

```
SI-03.1 (root)
├── SI-03.2 — depends on SI-03.1 (variables name its services)
│   └── SI-03.4 — depends on SI-03.1, SI-03.2 (storage running and configured)
│       └── SI-03.5 — depends on SI-03.3, SI-03.4 (row and upload are created together)
│           └── SI-03.6 — depends on SI-03.5 (completes the draft)
│               ├── SI-03.7 — depends on SI-03.6 (exposes the service)
│               └── SI-03.9 — depends on SI-03.6, SI-03.8 (consumes the job, uses the extraction)
│                   └── SI-03.10 — depends on SI-03.7, SI-03.9 (needs ready videos)
│                       └── SI-03.11 — depends on SI-03.10 (documents the final state)
└── SI-03.8 — depends on SI-03.1 (binaries in the image)
SI-03.3 (root, independent)
```

---

## Deliverables

- [ ] SI-03.1 — Preparar infraestrutura de storage e fila
- [ ] SI-03.2 — Criar namespaces de configuração
- [ ] SI-03.3 — Criar entidade Video e migration
- [ ] SI-03.4 — Implementar StorageService
- [ ] SI-03.5 — Pré-cadastrar vídeo como rascunho
- [ ] SI-03.6 — Assinar partes e concluir upload
- [ ] SI-03.7 — Expor endpoints de upload
- [ ] SI-03.8 — Extrair metadados e thumbnail
- [ ] SI-03.9 — Processar vídeos no worker
- [ ] SI-03.10 — Entregar streaming, download e thumbnail
- [ ] SI-03.11 — Atualizar documentação

**Full test suites** (inside the `nestjs-api` container):

- [ ] Unit and integration tests pass (`npm test -- --runInBand`)
- [ ] E2E tests pass (`npm run test:e2e`)
- [ ] Type check passes (`npx tsc --noEmit`)
- [ ] Lint passes (`npm run lint`)
