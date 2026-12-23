# phase-03-videos — Progress

**Status:** completed
**SIs:** 11/11 completed

### SI-03.1 — Preparar infraestrutura de storage e fila
- **Status:** completed
- **Tests:** no tests
- **Observations:** `minio/minio` images can no longer be pulled from Docker Hub or Quay; the stack uses the Chainguard rebuild pinned by digest (TD-03).

### SI-03.2 — Criar namespaces de configuração
- **Status:** completed
- **Tests:** 8/8 passing (env.validation.integration-spec.ts)
- **Observations:** `src/test/setup-env.ts` replaced `dotenv/config` in both Jest configs.

### SI-03.3 — Criar entidade Video e migration
- **Status:** completed
- **Tests:** 8/8 passing (video.entity.integration-spec.ts, migrations.integration-spec.ts)
- **Observations:** The migration test dropped tables in parallel and deadlocked once foreign keys were added; it now drops them in one statement.

### SI-03.4 — Implementar StorageService
- **Status:** completed
- **Tests:** 7/7 passing (storage.service.integration-spec.ts, storage.module.spec.ts)
- **Observations:** `paginateListParts` from the SDK loops forever against MinIO, which marks the last page with `NextPartNumberMarker: "0"`; parts are paged by `IsTruncated` instead.

### SI-03.5 — Pré-cadastrar vídeo como rascunho
- **Status:** completed
- **Tests:** 31/31 passing (public-id.util.spec.ts, videos.service.spec.ts, videos.service.integration-spec.ts, channels.service.integration-spec.ts)
- **Observations:** none

### SI-03.6 — Assinar partes e concluir upload
- **Status:** completed
- **Tests:** 28/28 passing (videos.service.spec.ts, videos.service.integration-spec.ts, video-processing.queue.integration-spec.ts)
- **Observations:** `Queue.add` waits forever when Redis is down, so the producer gives up after 3 seconds and answers 503. The `videos.service` files are shared with SI-03.5.

### SI-03.7 — Expor endpoints de upload
- **Status:** completed
- **Tests:** 20/20 passing (videos.e2e-spec.ts, videos.module.integration-spec.ts)
- **Observations:** The global limit of 10 requests per minute was too low for polling and playback; `VideosController` allows 120. `npm test` and `npm run test:e2e` now carry `--runInBand`, required since e2e suites share a database.

### SI-03.8 — Extrair metadados e thumbnail
- **Status:** completed
- **Tests:** 9/9 passing (media.service.integration-spec.ts)
- **Observations:** none

### SI-03.9 — Processar vídeos no worker
- **Status:** completed
- **Tests:** 9/9 passing (video.processor.spec.ts, worker.module.integration-spec.ts)
- **Observations:** `@nestjs/bullmq` only starts processors when `registerQueue` is imported; with the shared connection alone the worker boots and consumes nothing. The database connection moved to `DatabaseModule`, shared with the API.

### SI-03.10 — Entregar streaming, download e thumbnail
- **Status:** completed
- **Tests:** 17/17 passing (videos-delivery.e2e-spec.ts, openapi-export.integration-spec.ts)
- **Observations:** Also checked live with a 75MiB file in two parts through the worker container. A real 10GiB upload was not executed; the limit is covered by validation and part count tests.

### SI-03.11 — Atualizar documentação
- **Status:** completed
- **Tests:** no tests
- **Observations:** README and root `CLAUDE.md` also had outdated statements about the worker and the frontend, now corrected.
