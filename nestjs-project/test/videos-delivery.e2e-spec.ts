import { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { sampleVideo } from '../src/test/media-samples';
import { putParts } from '../src/test/upload';
import { waitFor } from '../src/test/wait-for';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { WorkerModule } from '../src/worker/worker.module';
import { createE2eApp, createOwner } from './helpers/e2e-app';

describe('Videos delivery (e2e)', () => {
  const file = sampleVideo();
  let app: INestApplication<App>;
  let worker: TestingModule;
  let publicId: string;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createE2eApp();
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
    await cleanAllTables(app.get(DataSource));
    publicId = await publish(await createOwner(app));
  }, 40000);

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  beforeEach(() => {
    app.get<ThrottlerStorageService>(ThrottlerStorage).storage.clear();
  });

  /** The whole flow through the API: draft, upload, completion, processing. */
  async function publish(owner: string): Promise<string> {
    const draft = await http()
      .post('/videos')
      .set('Authorization', owner)
      .send({
        title: 'Praia',
        filename: 'praia de verão.mp4',
        content_type: 'video/mp4',
        size_bytes: file.length,
      })
      .expect(201);
    const id = draft.body.public_id as string;
    const signed = await http()
      .post(`/videos/${id}/upload/part-urls`)
      .set('Authorization', owner)
      .send({ part_numbers: [1] })
      .expect(200);
    await putParts(file, draft.body.upload.part_size_bytes, [
      { partNumber: 1, url: signed.body.urls[0].url },
    ]);
    await http()
      .post(`/videos/${id}/upload/complete`)
      .set('Authorization', owner)
      .expect(202);
    await waitFor(async () => {
      const video = await app
        .get(DataSource)
        .getRepository(Video)
        .findOneByOrFail({ public_id: id });
      return video.status === VideoStatus.READY ? video : null;
    });
    return id;
  }

  async function follow(
    path: string,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const res = await http().get(`/videos/${publicId}/${path}`).expect(302);
    return fetch(res.headers.location, { headers });
  }

  it('returns the details without a token', async () => {
    const res = await http().get(`/videos/${publicId}`).expect(200);

    expect(res.body).toEqual({
      public_id: publicId,
      title: 'Praia',
      status: 'ready',
      duration_seconds: expect.closeTo(2, 0),
      size_bytes: file.length,
      width: 320,
      height: 240,
      channel: { name: expect.any(String), nickname: expect.any(String) },
      created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
  });

  it('streams a requested range with 206', async () => {
    const response = await follow('stream', { Range: 'bytes=100-199' });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('content-range')).toBe(
      `bytes 100-199/${file.length}`,
    );
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.equals(file.subarray(100, 200))).toBe(true);
  });

  it('downloads the original file with its name', async () => {
    const response = await follow('download');

    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="praia de ver_o.mp4"; filename*=UTF-8''praia%20de%20ver%C3%A3o.mp4`,
    );
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.equals(file)).toBe(true);
  });

  it('serves the generated thumbnail', async () => {
    const response = await follow('thumbnail');

    expect(response.headers.get('content-type')).toBe('image/jpeg');
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  describe('when the video is not ready', () => {
    const repository = () => app.get(DataSource).getRepository(Video);

    afterEach(() =>
      repository().update(
        { public_id: publicId },
        { status: VideoStatus.READY },
      ),
    );

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.ERROR])(
      'returns 404 with VIDEO_NOT_FOUND on every public route in %s',
      async (status) => {
        await repository().update({ public_id: publicId }, { status });

        for (const path of ['', '/stream', '/download', '/thumbnail']) {
          const res = await http().get(`/videos/${publicId}${path}`);
          expect(res.status).toBe(404);
          expect(res.body.error).toBe('VIDEO_NOT_FOUND');
        }
      },
    );
  });
});
