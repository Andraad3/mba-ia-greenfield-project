---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-22
scope_description: "Backend foundation for video upload and processing: background queue, 10GB upload protocol, object storage layout, worker runtime, metadata/thumbnail extraction, unique video URL, streaming/download delivery, and the video status lifecycle."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — receives the videos module (API), the video worker, the new Compose services (object storage, queue, worker) and the `videos` table.
- `next-frontend/` — no open decision in this document. The phase has no screen capability; the upload and playback UI belongs to later phases. Cross-layer TDs below only fix the contract a future client will consume.

**Fixed inputs (not reopened here):** object storage is S3-compatible, MinIO in development (`docs/diagrams/software-arch.mermaid`); PostgreSQL + TypeORM with versioned migrations (phase 01); global JWT guard, domain exceptions and error envelope (phase 02).

---

## TD-01: Background Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the message queue as "TBD". The queue has one producer (API) and one consumer (video worker). Jobs are few but long: each one reads a file of up to 10GB. The need is durability, retry with backoff, and recovery when a worker dies mid-job.

**Options:**

### Option A: BullMQ on Redis
- Job queue library with an official Nest integration (`@nestjs/bullmq`). A worker holds a renewable lock per job; when a worker dies, the lock expires and the job returns to the queue.
- **Pros:** Retry, exponential backoff, deduplication by job id and stalled-job recovery are built in. First-party Nest module matching the installed Nest 11. One light container.
- **Cons:** Adds Redis to the stack. The job is written outside the PostgreSQL transaction, so the API must handle "saved but not enqueued". Redis needs append-only persistence to survive restarts.

### Option B: RabbitMQ
- AMQP broker with acknowledgements and dead-letter exchanges, consumed through `@nestjs/microservices` or `amqplib`.
- **Pros:** Mature broker, language-agnostic consumers, flexible routing.
- **Cons:** Delayed retry with backoff must be assembled from TTL queues and dead-letter exchanges. Long jobs collide with the broker's consumer acknowledgement timeout. Routing features have no use with one producer and one consumer.

### Option C: pg-boss on PostgreSQL
- Queue stored in tables of the existing database, with polling workers.
- **Pros:** No new infrastructure. A job can be created inside the same transaction as the video row, which removes the dual-write problem.
- **Cons:** No official Nest module. The current major is ESM-only, which adds friction with this project's CommonJS + ts-jest setup. Queue load shares the main database, and the architecture diagram models the queue as a separate container.

**Recommendation:** **Option A (BullMQ on Redis)** — Retry, backoff and crash recovery for long jobs come ready, and the Nest 11 integration is first-party. The cost is the dual write between PostgreSQL and Redis, which TD-08 handles with an idempotent completion step. Pin the 11.x line of `@nestjs/bullmq` with BullMQ 5.x to match the installed Nest major.

**Decision:** A (BullMQ on Redis)

**Libraries:** `@nestjs/bullmq@^11.0.x`, `bullmq@^5.x`

---

## TD-02: Upload Protocol for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** The API must not hold a 10GB transfer. `docs/project-plan.md` section 4 also asks that an upload can be resumed after a connection failure. This contract binds the backend (which signs and completes) and any client (which slices and sends).

**Options:**

### Option A: Presigned S3 multipart upload
- The API creates the draft and opens a multipart upload; the client asks for presigned URLs and sends each part straight to storage; the API then completes the upload.
- **Pros:** File bytes never touch the API. A failed part is retried alone, and the list of stored parts allows resuming. S3 allows 10,000 parts of 5MiB to 5GiB, far above 10GB. Works the same on MinIO and S3.
- **Cons:** The client must slice the file and call several endpoints. Abandoned uploads leave parts in storage that need expiration.

### Option B: Single presigned PUT
- The API returns one URL and the client sends the whole file in one request.
- **Pros:** Simplest contract for both sides.
- **Cons:** A dropped connection at 9GB restarts from zero, against the resume requirement. A single PUT on S3 is limited to 5GB, so it does not reach 10GB in production.

### Option C: tus resumable protocol through the API
- A tus server embedded in the API receives chunks and forwards them to storage.
- **Pros:** Open protocol with ready-made clients and native resume.
- **Cons:** Every byte crosses the API process, which is exactly the load this phase must avoid. Adds a server library and upload state to operate.

**Recommendation:** **Option A (Presigned S3 multipart upload)** — It is the only option that reaches 10GB on S3, resumes per part and keeps the API out of the data path. The API uses fixed 64MiB parts (160 parts for 10GiB), caps the declared size at 10GiB, and reads the stored parts from storage on completion instead of trusting sizes or ETags sent by the client.

**Decision:** A (Presigned S3 multipart upload)

**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

---

## TD-03: Object Storage Layout and Endpoints

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** S3/MinIO is given; how to organize it is not. A presigned URL is bound to the host it was signed for, and inside Compose the API reaches storage by service name while a browser on the host machine cannot. Separately, the upstream MinIO project was archived in 2026 and its official images were removed from Docker Hub, so the image source also needs a choice.

**Options:**

### Option A: One private bucket, key prefix per video, two endpoints
- Objects live at `videos/{videoId}/source` and `videos/{videoId}/thumbnail.jpg`. The internal endpoint serves API and worker operations; a separate public endpoint is used only to sign URLs given to clients.
- **Pros:** Everything about a video shares a prefix, so cleanup and lifecycle rules are simple. Nothing is public without a signature. In production both endpoints collapse into the same S3 host.
- **Cons:** Two endpoint variables to configure. Thumbnails also need signed URLs.

### Option B: Two buckets, private videos and public thumbnails
- Videos stay private and thumbnails are served anonymously.
- **Pros:** Thumbnails are cacheable by a CDN without signatures.
- **Cons:** Thumbnails of drafts become readable by anyone holding the URL. Two buckets with different policies to provision and test. The two-endpoint problem remains.

**Recommendation:** **Option A (One private bucket, key prefix per video, two endpoints)** — Drafts must not leak, and one policy is easier to keep correct. For the image, use the MinIO rebuild published by Chainguard, pinned by digest, because `minio/minio` can no longer be pulled. The original filename is stored in the database and never used in a key.

**Decision:** A (One private bucket, key prefix per video, two endpoints)

---

## TD-04: Worker Runtime

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** Media processing must not compete with HTTP requests. The worker needs the same entities, configuration and storage client as the API.

**Options:**

### Option A: Separate container, same codebase, own entrypoint
- A second Compose service starts `src/worker.ts`, a Nest application context without an HTTP server that registers only the consumer.
- **Pros:** Isolates CPU and memory, and scales and restarts independently. Reuses entities, config and services without duplication. Matches the "Video Worker" container in the architecture diagram.
- **Cons:** API and worker deploy from the same source version. The image must include FFmpeg.

### Option B: Consumer inside the API process
- The API registers the BullMQ processor itself.
- **Pros:** No extra container.
- **Cons:** Processing and HTTP share the same process and restart together. Contradicts the target architecture and the phase requirement of a real worker.

### Option C: Separate project for the worker
- A new package with its own dependencies and entities.
- **Pros:** Smallest worker image and full independence.
- **Cons:** Duplicates the video entity, config and storage code, or forces a shared package the monorepo does not have.

**Recommendation:** **Option A (Separate container, same codebase, own entrypoint)** — It gives process isolation without duplicating the domain model.

**Decision:** A (Separate container, same codebase, own entrypoint)

---

## TD-05: Metadata Extraction and Thumbnail Generation

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The worker needs duration, resolution, codecs and one frame from files of up to 10GB. Downloading the whole file for that would cost disk and time.

**Options:**

### Option A: Call ffprobe and ffmpeg directly, reading from a presigned URL
- The worker spawns the binaries with an argument array and a short-lived internal URL. They fetch only the byte ranges they need.
- **Pros:** No full download and no temporary 10GB file. No wrapper dependency. Process timeout and exit code are under our control.
- **Cons:** Argument building and JSON parsing are our code. Depends on range support in storage, which S3 and MinIO have.

### Option B: fluent-ffmpeg wrapper
- Node wrapper with a chainable API over the same binaries.
- **Pros:** Friendlier API for complex pipelines.
- **Cons:** The package is marked as no longer supported on npm. This phase needs only two short commands.

### Option C: Download to local disk, then process
- The worker copies the object to a volume and runs the binaries on the local file.
- **Pros:** Most predictable input for unusual containers.
- **Cons:** Up to 10GB of transfer and disk per job to read a few megabytes.

**Recommendation:** **Option A (Call ffprobe and ffmpeg directly, reading from a presigned URL)** — Two commands do not justify an unsupported wrapper, and range reads keep cost independent of file size. Binaries come from the Debian package in the project image. The frame is taken at 10% of the duration, which avoids black opening frames, and saved as JPEG.

**Decision:** A (Call ffprobe and ffmpeg directly, reading from a presigned URL)

---

## TD-06: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** `docs/project-plan.md` section 4 asks for a short URL that never conflicts. The identifier is visible to clients and appears in every video route.

**Options:**

### Option A: Random 11-character id with a unique constraint
- 8 random bytes from Node's `crypto`, encoded as base64url, stored in a unique column. An insert that collides is retried with a new value.
- **Pros:** Short, not guessable in sequence, no dependency. The database constraint is the guarantee against conflicts, not probability.
- **Cons:** A second identifier besides the UUID primary key.

### Option B: Expose the UUID primary key
- The URL uses the existing `id`.
- **Pros:** Nothing to generate.
- **Cons:** 36 characters, which does not meet the "short URL" requirement, and ties the public URL to the internal key.

### Option C: Slug from the title
- The URL derives from the title plus a suffix on conflict.
- **Pros:** Readable URLs.
- **Cons:** The title changes in phase 04, so links would break or need redirects. Conflicts are frequent.

**Recommendation:** **Option A (Random 11-character id with a unique constraint)** — 64 random bits make collisions rare and the unique constraint plus retry makes them harmless.

**Decision:** A (Random 11-character id with a unique constraint)

---

## TD-07: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Players request byte ranges and expect `206 Partial Content`. Depends on TD-03, since the bucket is private.

**Options:**

### Option A: API redirects to a presigned storage URL
- The API checks access, then answers `302` to a short-lived URL. Storage serves the ranges with `206`. Download uses the same path with a signed `attachment` disposition.
- **Pros:** Video bytes never cross the API. Range handling is done by storage. Matches the "Frontend streams from Object Storage" relation in the architecture diagram.
- **Cons:** A signed URL works for whoever holds it until it expires. The client must reach the storage host.

### Option B: API proxies the ranges
- The API reads the `Range` header, fetches that range from storage and pipes it back with `206`.
- **Pros:** Storage stays unreachable from outside and access can be cut at any moment.
- **Cons:** All playback traffic goes through the Node process, repeating on the way out the problem TD-02 avoids on the way in.

### Option C: Adaptive streaming (HLS)
- The worker transcodes into segments and playlists at several qualities.
- **Pros:** Best playback on unstable networks.
- **Cons:** Requires full transcoding, with much more CPU, time and storage. No capability in this phase asks for multiple qualities.

**Recommendation:** **Option A (API redirects to a presigned storage URL)** — It meets both capabilities while the API only authorizes. The URL lasts long enough for a viewing session, because players keep using the redirected address for later ranges.

**Decision:** A (API redirects to a presigned storage URL)

---

## TD-08: Video Status Lifecycle and Failure Handling

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The status must reflect reality in the database even if a request, the queue or the worker fails halfway. Depends on TD-01: PostgreSQL and Redis do not share a transaction.

**Options:**

### Option A: Four states with an idempotent completion step
- `draft → processing → ready | error`. Completing the upload finishes it in storage, commits `processing`, then enqueues a job whose id is the video id. Repeating the call after a failure continues from where it stopped, and the queue ignores a duplicate job id.
- **Pros:** Small, matches the states asked for in the phase. No extra table. Every partial failure is repaired by repeating the same request.
- **Cons:** If the enqueue fails and the client never retries, the video stays in `processing`.

### Option B: Transactional outbox
- The status change and an outbox row are committed together, and a relay publishes pending rows to the queue.
- **Pros:** No lost job, independent of the client.
- **Cons:** Extra table, relay process and cleanup for a single event type.

### Option C: Storage events trigger processing
- MinIO notifies the queue when an object is created.
- **Pros:** Processing starts even if the client never calls the completion endpoint.
- **Cons:** Event configuration differs between MinIO and S3. The API loses the point where it validates size before processing.

**Recommendation:** **Option A (Four states with an idempotent completion step)** — An outbox is disproportionate for one event. The job runs up to 3 attempts with exponential backoff; an invalid media file fails at once, without retry. After the last failure the video becomes `error` with a stored reason, and the source file is kept for diagnosis. The worker only changes a video that is still `processing`, so a job delivered twice has no effect.

**Decision:** A (Four states with an idempotent completion step)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Background Queue Technology | A (BullMQ on Redis) | A |
| TD-02 | Cross-layer | Upload Protocol for Files up to 10GB | A (Presigned S3 multipart upload) | A |
| TD-03 | Backend | Object Storage Layout and Endpoints | A (One private bucket, two endpoints) | A |
| TD-04 | Backend | Worker Runtime | A (Separate container, same codebase) | A |
| TD-05 | Backend | Metadata Extraction and Thumbnail Generation | A (Direct ffprobe/ffmpeg over URL) | A |
| TD-06 | Cross-layer | Unique Video URL Identifier | A (Random 11-character id) | A |
| TD-07 | Cross-layer | Streaming and Download Delivery | A (Redirect to presigned URL) | A |
| TD-08 | Backend | Video Status Lifecycle and Failure Handling | A (Four states, idempotent completion) | A |
