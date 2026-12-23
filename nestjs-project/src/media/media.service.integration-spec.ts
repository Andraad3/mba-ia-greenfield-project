import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { sampleAudio, sampleVideo } from '../test/media-samples';
import { MediaModule } from './media.module';
import { InvalidMediaError, MediaService } from './media.service';

/** Reads width and height from the start-of-frame segment of a JPEG. */
function jpegSize(image: Buffer): { width: number; height: number } {
  for (let offset = 2; offset < image.length; ) {
    const marker = image[offset + 1];
    if (marker >= 0xc0 && marker <= 0xc2) {
      return {
        height: image.readUInt16BE(offset + 5),
        width: image.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + image.readUInt16BE(offset + 2);
  }
  throw new Error('Not a JPEG');
}

describe('MediaService (integration)', () => {
  let media: MediaService;
  let storage: StorageService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
        MediaModule,
      ],
    }).compile();
    media = module.get(MediaService);
    storage = module.get(StorageService);
  });

  async function store(content: Buffer): Promise<string> {
    const key = `tests/${randomUUID()}`;
    await storage.putObject(key, content, 'video/mp4');
    return storage.signInternalReadUrl(key, 60);
  }

  it('should extract duration and metadata from a real clip', async () => {
    const info = await media.probe(await store(sampleVideo()));

    expect(info.durationSeconds).toBeCloseTo(2, 0);
    expect(info.metadata).toEqual({
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: 10,
      bit_rate: expect.any(Number),
      format: 'mov,mp4,m4a,3gp,3g2,mj2',
    });
  });

  it('should capture a JPEG with the size of a small video', async () => {
    const image = await media.captureThumbnail(await store(sampleVideo()), 2);

    expect(jpegSize(image)).toEqual({ width: 320, height: 240 });
  });

  it('should limit the thumbnail of a large video to 1280 pixels', async () => {
    const url = await store(sampleVideo('1920x1080'));

    expect(jpegSize(await media.captureThumbnail(url, 2))).toEqual({
      width: 1280,
      height: 720,
    });
  });

  it('should fall back to the first frame when the position has none', async () => {
    const url = await store(sampleVideo());

    const image = await media.captureThumbnail(url, 1000);

    expect(jpegSize(image).width).toBe(320);
  });

  it.each([
    ['only audio', () => sampleAudio()],
    ['text', () => Buffer.from('this is not a video '.repeat(100))],
    ['a truncated video', () => sampleVideo().subarray(0, 2000)],
  ])('should report a file with %s as invalid media', async (_case, make) => {
    await expect(media.probe(await store(make()))).rejects.toThrow(
      InvalidMediaError,
    );
  });

  it('should reject a playlist without requesting the address it points to', async () => {
    let requests = 0;
    const target = createServer((_req, res) => {
      requests++;
      res.end();
    }).listen(0);
    const { port } = target.address() as AddressInfo;
    const url = await store(
      Buffer.from(
        `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nhttp://127.0.0.1:${port}/a.ts\n#EXT-X-ENDLIST\n`,
      ),
    );

    await expect(media.probe(url)).rejects.toThrow(InvalidMediaError);

    expect(requests).toBe(0);
    target.close();
  });

  it('should report an unreachable source as retryable, without its URL', async () => {
    const url = 'http://127.0.0.1:1/source?X-Amz-Signature=secret';

    const error = await media.probe(url).catch((cause: Error) => cause);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(InvalidMediaError);
    expect((error as Error).message).toContain('Connection refused');
    expect((error as Error).message).not.toContain('secret');
  });
});
