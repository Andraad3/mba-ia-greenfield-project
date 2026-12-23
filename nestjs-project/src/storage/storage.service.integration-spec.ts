import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const MIB = 1024 * 1024;

describe('StorageService (integration)', () => {
  let storage: StorageService;
  let key: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
    storage = module.get(StorageService);
  });

  beforeEach(() => {
    key = `tests/${randomUUID()}`;
  });

  async function sendPart(
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<number> {
    const url = await storage.signPartUrl(key, uploadId, partNumber, 60);
    const response = await fetch(url, {
      method: 'PUT',
      body: new Uint8Array(body),
    });
    return response.status;
  }

  it('should assemble an object from parts sent through signed URLs', async () => {
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

    expect(await sendPart(uploadId, 1, Buffer.alloc(5 * MIB, 'a'))).toBe(200);
    expect(await sendPart(uploadId, 2, Buffer.alloc(10, 'b'))).toBe(200);
    const parts = await storage.listParts(key, uploadId);
    await storage.completeMultipartUpload(key, uploadId, parts!);

    expect(parts!.map((part) => part.partNumber)).toEqual([1, 2]);
    expect(await storage.getObjectSize(key)).toBe(5 * MIB + 10);
  });

  it('should return null when listing parts of an aborted upload', async () => {
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    await storage.abortMultipartUpload(key, uploadId);

    expect(await storage.listParts(key, uploadId)).toBeNull();
  });

  it('should return null for the size of a missing object', async () => {
    expect(await storage.getObjectSize(key)).toBeNull();
  });

  it('should answer range requests with partial content', async () => {
    await storage.putObject(key, Buffer.from('0123456789'), 'video/mp4');
    const url = await storage.signPublicReadUrl(key, { expiresIn: 60 });

    const response = await fetch(url, { headers: { Range: 'bytes=2-5' } });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await response.text()).toBe('2345');
  });

  it('should force the download filename, including non-ASCII names', async () => {
    await storage.putObject(key, Buffer.from('x'), 'video/mp4');
    const url = await storage.signPublicReadUrl(key, {
      expiresIn: 60,
      downloadFilename: 'férias "2026".mp4',
    });

    const response = await fetch(url);

    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="f_rias _2026_.mp4"; filename*=UTF-8''f%C3%A9rias%20%222026%22.mp4`,
    );
  });

  it('should refuse a signed URL whose parameters were changed', async () => {
    await storage.putObject(key, Buffer.from('x'), 'video/mp4');
    const url = new URL(
      await storage.signPublicReadUrl(key, { expiresIn: 60 }),
    );
    url.searchParams.set('X-Amz-Expires', '600');

    expect((await fetch(url)).status).toBe(403);
  });
});
