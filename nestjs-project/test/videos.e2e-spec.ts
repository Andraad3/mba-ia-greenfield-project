import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { putParts } from '../src/test/upload';
import { VIDEO_PROCESSING_QUEUE } from '../src/videos/video-processing.queue';
import { createE2eApp, createOwner } from './helpers/e2e-app';

const PART = 5 * 1024 * 1024;
const draft = {
  title: 'Minhas férias',
  filename: 'ferias.mp4',
  content_type: 'video/mp4',
  size_bytes: PART + 10,
};

describe('Videos upload (e2e)', () => {
  let app: INestApplication<App>;
  let queue: Queue;
  let owner: string;

  beforeAll(async () => {
    app = await createE2eApp();
    queue = app.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  }, 30000);

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(app.get(DataSource));
    await queue.obliterate({ force: true });
    app.get<ThrottlerStorageService>(ThrottlerStorage).storage.clear();
    owner = await createOwner(app);
  });

  const http = () => request(app.getHttpServer());

  async function createDraft(body: object = draft): Promise<string> {
    const res = await http()
      .post('/videos')
      .set('Authorization', owner)
      .send(body)
      .expect(201);
    return res.body.public_id as string;
  }

  async function sendParts(publicId: string, parts: number[]): Promise<void> {
    const res = await http()
      .post(`/videos/${publicId}/upload/part-urls`)
      .set('Authorization', owner)
      .send({ part_numbers: parts })
      .expect(200);
    const urls = (res.body.urls as { part_number: number; url: string }[]).map(
      ({ part_number, url }) => ({ partNumber: part_number, url }),
    );
    await putParts(Buffer.alloc(draft.size_bytes, 'v'), PART, urls);
  }

  describe('POST /videos', () => {
    it('returns 201 with a draft and the part plan', async () => {
      const res = await http()
        .post('/videos')
        .set('Authorization', owner)
        .send(draft)
        .expect(201);

      expect(res.body).toEqual({
        public_id: expect.stringMatching(/^[\w-]{11}$/),
        title: 'Minhas férias',
        status: 'draft',
        upload: { part_size_bytes: PART, part_count: 2 },
      });
    });

    it('accepts exactly 10GiB', async () => {
      const res = await http()
        .post('/videos')
        .set('Authorization', owner)
        .send({ ...draft, size_bytes: 10737418240 })
        .expect(201);

      expect(res.body.upload.part_count).toBe(2048);
    });

    it.each([
      ['a file above 10GiB', { size_bytes: 10737418241 }],
      ['an empty file', { size_bytes: 0 }],
      ['a type that is not video', { content_type: 'application/pdf' }],
      ['a blank title', { title: '   ' }],
      ['a NUL character in the title', { title: 'a\u0000b' }],
      ['a line break in the filename', { filename: 'a\r\nb.mp4' }],
      ['an unknown field', { status: 'ready' }],
    ])('returns 400 with VALIDATION_ERROR for %s', async (_case, change) => {
      const res = await http()
        .post('/videos')
        .set('Authorization', owner)
        .send({ ...draft, ...change })
        .expect(400);

      expect(res.body.error).toBe('VALIDATION_ERROR');
    });
  });

  describe('upload cycle', () => {
    it('resumes an interrupted upload and schedules processing', async () => {
      const publicId = await createDraft();
      await sendParts(publicId, [1]);

      const interrupted = await http()
        .get(`/videos/${publicId}/upload`)
        .set('Authorization', owner)
        .expect(200);
      expect(interrupted.body).toEqual({
        public_id: publicId,
        status: 'draft',
        part_size_bytes: PART,
        part_count: 2,
        uploaded_parts: [1],
        processing_error: null,
      });

      await sendParts(publicId, [2]);
      const completed = await http()
        .post(`/videos/${publicId}/upload/complete`)
        .set('Authorization', owner)
        .expect(202);

      expect(completed.body).toEqual({
        public_id: publicId,
        status: 'processing',
      });
      expect(await queue.getJobs()).toHaveLength(1);
    });

    it('returns 409 with VIDEO_UPLOAD_INCOMPLETE while a part is missing', async () => {
      const publicId = await createDraft();
      await sendParts(publicId, [1]);

      const res = await http()
        .post(`/videos/${publicId}/upload/complete`)
        .set('Authorization', owner)
        .expect(409);

      expect(res.body.error).toBe('VIDEO_UPLOAD_INCOMPLETE');
    });

    it('returns 409 with VIDEO_UPLOAD_NOT_OPEN for part URLs after completion', async () => {
      const publicId = await createDraft();
      await sendParts(publicId, [1, 2]);
      await http()
        .post(`/videos/${publicId}/upload/complete`)
        .set('Authorization', owner)
        .expect(202);

      const res = await http()
        .post(`/videos/${publicId}/upload/part-urls`)
        .set('Authorization', owner)
        .send({ part_numbers: [1] })
        .expect(409);

      expect(res.body.error).toBe('VIDEO_UPLOAD_NOT_OPEN');
    });

    it('returns 400 with INVALID_PART_NUMBER above the part count', async () => {
      const publicId = await createDraft();

      const res = await http()
        .post(`/videos/${publicId}/upload/part-urls`)
        .set('Authorization', owner)
        .send({ part_numbers: [3] })
        .expect(400);

      expect(res.body.error).toBe('INVALID_PART_NUMBER');
    });

    it.each([[[]], [[0]], [[1, 1]], [['1x']]])(
      'returns 400 with VALIDATION_ERROR for part_numbers %j',
      async (partNumbers) => {
        const publicId = await createDraft();

        const res = await http()
          .post(`/videos/${publicId}/upload/part-urls`)
          .set('Authorization', owner)
          .send({ part_numbers: partNumbers })
          .expect(400);

        expect(res.body.error).toBe('VALIDATION_ERROR');
      },
    );
  });

  describe('access', () => {
    const routes = [
      ['get', 'upload', undefined],
      ['post', 'upload/part-urls', { part_numbers: [1] }],
      ['post', 'upload/complete', undefined],
    ] as const;

    it('returns 401 on every upload route without a token', async () => {
      const publicId = await createDraft();
      await http().post('/videos').send(draft).expect(401);
      for (const [method, path, body] of routes) {
        await http()
          [method](`/videos/${publicId}/${path}`)
          .send(body)
          .expect(401);
      }
    });

    it('answers another user as if the video did not exist', async () => {
      const publicId = await createDraft();
      const stranger = await createOwner(app);

      for (const [method, path, body] of routes) {
        const foreign = await http()
          [method](`/videos/${publicId}/${path}`)
          .set('Authorization', stranger)
          .send(body)
          .expect(404);
        const missing = await http()
          [method](`/videos/doesnotexis/${path}`)
          .set('Authorization', stranger)
          .send(body)
          .expect(404);

        expect(foreign.body.error).toBe('VIDEO_NOT_FOUND');
        expect(foreign.body).toEqual(missing.body);
      }
    });
  });
});
