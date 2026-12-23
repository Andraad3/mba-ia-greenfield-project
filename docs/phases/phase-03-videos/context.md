---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-22T22:54:51-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-22T23:19:45-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-22T22:55:03-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-22T22:55:03-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-22T22:54:51-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities**

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** edição de título/descrição, categorias, visibilidade pública/unlisted e publicação (Fase 04); página e player de vídeo (Fase 05); transcodificação em múltiplas qualidades (não consta em nenhuma capacidade).

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — nenhuma capacidade desta fase descreve tela.

**Sequencing notes:** Depends on Fase 01 — Configuração Base do Projeto and Fase 02 — Cadastro, Login e Gerenciamento de Conta.

**Neighbors (for boundary detection only):** Fase 02 (prior), Fase 04 — Gerenciamento de Vídeos e Canal (next).

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Background Queue Technology | decided | A (BullMQ on Redis) | @nestjs/bullmq@^11.0.x, bullmq@^5.x |
| phase-03-videos/TD-02 | phase | Cross-layer | Upload Protocol for Files up to 10GB | decided | A (Presigned S3 multipart upload) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-03 | phase | Backend | Object Storage Layout and Endpoints | decided | A (One private bucket, key prefix per video, two endpoints) | — |
| phase-03-videos/TD-04 | phase | Backend | Worker Runtime | decided | A (Separate container, same codebase, own entrypoint) | — |
| phase-03-videos/TD-05 | phase | Backend | Metadata Extraction and Thumbnail Generation | decided | A (Call ffprobe and ffmpeg directly, reading from a presigned URL) | — |
| phase-03-videos/TD-06 | phase | Cross-layer | Unique Video URL Identifier | decided | A (Random 11-character id with a unique constraint) | — |
| phase-03-videos/TD-07 | phase | Cross-layer | Streaming and Download Delivery | decided | A (API redirects to a presigned storage URL) | — |
| phase-03-videos/TD-08 | phase | Backend | Video Status Lifecycle and Failure Handling | decided | A (Four states with an idempotent completion step) | — |

_Source files:_

- `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)

## Capability Coverage

| Capability | Covered by |
|------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-04 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-08 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-08 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-05 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-06 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-07 |
| Download do vídeo pelo usuário | phase-03-videos/TD-07 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ on Redis — Retry, backoff and crash recovery for long jobs come ready, and the Nest 11 integration is first-party. The cost is the dual write between PostgreSQL and Redis, which TD-08 handles with an idempotent completion step. Pin the 11.x line of `@nestjs/bullmq` with BullMQ 5.x to match the installed Nest major.

**Libraries:** `@nestjs/bullmq@^11.0.x`, `bullmq@^5.x`

### phase-03-videos/TD-02

**Recommendation:** Presigned S3 multipart upload — It is the only option that reaches 10GB on S3, resumes per part and keeps the API out of the data path. The API uses fixed 64MiB parts (160 parts for 10GiB), caps the declared size at 10GiB, and reads the stored parts from storage on completion instead of trusting sizes or ETags sent by the client.

**Libraries:** `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x`

### phase-03-videos/TD-03

**Recommendation:** One private bucket, key prefix per video, two endpoints — Drafts must not leak, and one policy is easier to keep correct. For the image, use the MinIO rebuild published by Chainguard, pinned by digest, because `minio/minio` can no longer be pulled. The original filename is stored in the database and never used in a key.

**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** Separate container, same codebase, own entrypoint — It gives process isolation without duplicating the domain model.

**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** Call ffprobe and ffmpeg directly, reading from a presigned URL — Two commands do not justify an unsupported wrapper, and range reads keep cost independent of file size. Binaries come from the Debian package in the project image. The frame is taken at 10% of the duration, which avoids black opening frames, and saved as JPEG.

**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** Random 11-character id with a unique constraint — 64 random bits make collisions rare and the unique constraint plus retry makes them harmless.

**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** API redirects to a presigned storage URL — It meets both capabilities while the API only authorizes. The URL lasts long enough for a viewing session, because players keep using the redirected address for later ranges.

**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** Four states with an idempotent completion step — An outbox is disproportionate for one event. The job runs up to 3 attempts with exponential backoff; an invalid media file fails at once, without retry. After the last failure the video becomes `error` with a stored reason, and the source file is kept for diagnosis. The worker only changes a video that is still `processing`, so a job delivered twice has no effect.

**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_
- Every endpoint is protected by a global JWT guard; public routes opt out with `@Public()`. _(from phase 02)_
- Services throw `DomainException` subclasses (`errorCode`, `httpStatus`); `DomainExceptionFilter` maps them to `{ statusCode, error, message }`. _(from phase 02)_
- Global `ValidationPipe` with `whitelist`, `forbidNonWhitelisted` and `transform`; validation errors use `error: VALIDATION_ERROR`. _(from phase 02)_
- Each user has exactly one channel (`channels.user_id` unique), created at registration by `ChannelsService`. _(from phase 02)_
- Integration and e2e tests use the real services from Compose and run with `--runInBand`. _(from phase 02)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | Delivered later by the `phase-02-auth-frontend` slice; no effect on this phase. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity | Integration: constraints, defaults |
| Service with branching + DB | Unit (mock repository) + Integration (real DB) |
| Service with side-effect dependency (storage, queue) | Integration against the real service |
| Queue processor | Unit for branches + Integration with real DB, storage and queue |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only |
| DTO | E2E: one validation wiring test per endpoint |
| Config validation | Integration: env schema |

_Guide conflict: `references/external-systems.md` prescribes local filesystem for object storage tests._
