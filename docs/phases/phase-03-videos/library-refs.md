---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-22"
  "bullmq":
    version: "^5.81.6"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-22"
  "@aws-sdk/client-s3":
    version: "^3.1196.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-22"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1196.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-22"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-22T23:19:45-03:00"
---

# Library References — phase-03-videos

Notes taken from the Context7 documentation of the libraries decided in this phase, written for how this project uses them.

---

### @nestjs/bullmq

**Version line:** `^11.0.5` (matches `@nestjs/core` 11.1.16 installed; the 12.x line targets the next Nest major).
**Decided in:** `phase-03-videos/TD-01`.

- `BullModule.forRootAsync({ inject, useFactory })` holds the shared `connection` and `prefix`.
- `BullModule.registerQueueAsync({ name, inject, useFactory })` registers the producer; options given here override the shared ones.
- A consumer is a class with `@Processor(queueName, workerOptions)` that extends `WorkerHost` and implements `process(job)`.
- `@OnWorkerEvent('failed')` binds a method to the worker event. It must not live in a request-scoped provider.

### bullmq

**Version line:** `^5.81.6`.
**Decided in:** `phase-03-videos/TD-01`, used by `phase-03-videos/TD-08`.

- `attempts` counts all tries, and its default is 1. `backoff: { type: 'exponential', delay }` spaces the retries.
- Adding a job with a `jobId` that already exists is a no-op. This is what makes re-enqueueing safe.
- Throwing `UnrecoverableError` moves the job to failed without further attempts.
- Delivery is at-least-once: a worker that loses its lock (30s, renewed at half that time) has its job run again, so processing must tolerate repetition.
- Workers need `maxRetriesPerRequest: null`, which BullMQ sets by itself. The producer should fail fast instead, so an HTTP request does not hang while Redis is down.

### @aws-sdk/client-s3

**Version line:** `^3.1196.0`.
**Decided in:** `phase-03-videos/TD-02`.

- Commands used: `CreateMultipartUpload`, `UploadPart` (only signed), `ListParts`, `CompleteMultipartUpload`, `HeadObject`, `GetObject` (only signed), `PutObject`.
- Page `ListParts` by `IsTruncated` and `NextPartNumberMarker`. Do not use `paginateListParts`: MinIO marks the last page with `"0"` and the paginator never ends.
- MinIO needs `forcePathStyle: true`.
- By default the client adds checksums to requests. `requestChecksumCalculation: 'WHEN_REQUIRED'` keeps them out of presigned part URLs, which the client could not satisfy.

### @aws-sdk/s3-request-presigner

**Version line:** `^3.1196.0` (same as the client).
**Decided in:** `phase-03-videos/TD-02`.

- `getSignedUrl(client, command, { expiresIn })`; the default expiration is 900 seconds.
- The signature covers the host, so the client used for signing must be configured with the endpoint the consumer will call.
- `ResponseContentDisposition` on `GetObjectCommand` is signed into the URL and forces the download filename.
