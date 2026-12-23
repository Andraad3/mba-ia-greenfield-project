> Part of the `testing-guide-nestjs-project` skill (see `../SKILL.md`).

# External System Strategies

How each external system is handled in tests. These strategies were confirmed with the team.

---

## PostgreSQL — Real (Docker)

**Strategy:** Real database via the Docker `db` service (already in `compose.yaml`).

**Connection config for tests:**
```typescript
{
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_DATABASE ?? 'streamtube',
  synchronize: true, // auto-create tables in test setup
}
```

**Test isolation:**
- Use `dataSource.query('DELETE FROM "table_name"')` to clean tables between tests
- Do NOT use `repository.delete({})` — throws `Empty criteria(s) are not allowed`
- Alternative: `repository.clear()` (truncates the table)
- For complex foreign key chains, delete in reverse dependency order or use `TRUNCATE ... CASCADE`
- Use `beforeEach` for cleanup to ensure each test starts with a clean state

**Entity setup:**
- Use `synchronize: true` in test DataSource to auto-create tables from entities
- For integration tests, import only the entities needed by the test — not all entities
- For E2E tests, import `AppModule` which includes all entities via their domain modules

---

## Object Storage — MinIO (Docker)

**Strategy:** Real MinIO via the Docker `minio` service, through the same `StorageService` used in production. No filesystem adapter: signed URLs, multipart uploads and range requests only exist in a real S3 API.

**Test isolation:**
- Use a random key per test, such as `tests/${randomUUID()}`; there is no need to empty the bucket
- `src/test/setup-env.ts` points `S3_PUBLIC_ENDPOINT` to the Compose service, so tests can call signed URLs from inside the container

**Integration test:**
```typescript
it('should answer range requests with partial content', async () => {
  await storage.putObject(key, Buffer.from('0123456789'), 'video/mp4');
  const url = await storage.signPublicReadUrl(key, { expiresIn: 60 });

  const response = await fetch(url, { headers: { Range: 'bytes=2-5' } });

  expect(response.status).toBe(206);
});
```

**Media files:** generate them with `sampleVideo()` and `sampleAudio()` from `src/test/media-samples.ts` instead of committing binaries.

---

## Message Queue — BullMQ on Redis (Docker)

**Strategy:** Real Redis via the Docker `redis` service.

**Test isolation:**
- `src/test/setup-env.ts` sets a `QUEUE_PREFIX` for tests, so the `video-worker` container never takes their jobs
- Call `queue.obliterate({ force: true })` in `beforeEach`

**Publisher tests:** assert the job is stored with the right data and options.

```typescript
const queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
await producer.enqueue(videoId);
expect(await queue.getJob(videoId)).toMatchObject({ data: { videoId } });
```

**Consumer tests:** boot `WorkerModule`, call `module.init()` (which starts the processors), add a job and wait for the outcome in the database with `waitFor` from `src/test/wait-for.ts`.

---

## Email — Mailpit (Real SMTP Capture)

**Strategy:** Mailpit — a local SMTP server that captures all emails for inspection via its API. No emails are actually delivered.

**Setup:**
- Add Mailpit to `compose.yaml`:
```yaml
mailpit:
  image: axllent/mailpit
  ports:
    - "1025:1025"   # SMTP
    - "8025:8025"   # Web UI / API
```

**NestJS configuration:**
```typescript
// In mail module or config
{
  transport: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 1025),
  },
}
```

**Integration test:**
```typescript
describe('MailService (integration)', () => {
  beforeEach(async () => {
    // Clear all captured emails via Mailpit API
    await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
  });

  it('should send confirmation email', async () => {
    await mailService.sendConfirmation('user@test.com', 'token-123');

    // Query Mailpit API for captured emails
    const response = await fetch('http://localhost:8025/api/v1/messages');
    const data = await response.json();

    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].To[0].Address).toBe('user@test.com');
    expect(data.messages[0].Subject).toContain('confirm');
  });
});
```

**Key points:**
- Mailpit captures ALL emails — no mocking, no side effects
- Use Mailpit's REST API (`http://localhost:8025/api/v1/messages`) to inspect sent emails
- Clear captured emails in `beforeEach` to ensure test isolation
- Web UI at `http://localhost:8025` for manual debugging
- Tests the full SMTP transport path — if the SMTP config is wrong, the test fails
