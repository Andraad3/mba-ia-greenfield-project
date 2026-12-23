import { QueryFailedError } from 'typeorm';
import { type Video, VideoStatus } from './entities/video.entity';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  VideoNotFoundException,
  VideoUploadIncompleteException,
  VideoUploadNotOpenException,
} from './videos.exceptions';
import { VideosService } from './videos.service';

const PART = 5 * 1024 * 1024;

function uniqueViolation(column: string): QueryFailedError {
  const driverError = Object.assign(new Error('duplicate key'), {
    code: '23505',
    detail: `Key (${column})=(x) already exists.`,
  });
  return new QueryFailedError('INSERT', [], driverError);
}

function makeVideo(overrides: Partial<Video> = {}): Video {
  return {
    id: 'video-id',
    public_id: 'publicid_01',
    status: VideoStatus.DRAFT,
    size_bytes: PART + 10,
    part_size_bytes: PART,
    storage_key: 'videos/video-id/source',
    upload_id: 'upload-id',
    ...overrides,
  } as Video;
}

function setup(owned: Video | null = null) {
  const queryBuilder = {
    addSelect: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(owned),
  };
  const videos = {
    create: jest.fn((video: Partial<Video>) => ({ ...video })),
    insert: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn(() => queryBuilder),
  };
  const channels = {
    findByUserId: jest.fn().mockResolvedValue({ id: 'channel-id' }),
  };
  const storage = {
    createMultipartUpload: jest.fn().mockResolvedValue('upload-id'),
    abortMultipartUpload: jest.fn().mockResolvedValue(undefined),
    completeMultipartUpload: jest.fn().mockResolvedValue(true),
    listParts: jest.fn().mockResolvedValue([]),
    getObjectSize: jest.fn().mockResolvedValue(null),
    signPartUrl: jest.fn((_key, _upload, part: number) =>
      Promise.resolve(`http://storage/${part}`),
    ),
  };
  const queue = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const service = new VideosService(
    videos as any,
    channels as any,
    storage as any,
    queue as any,
    {
      uploadPartSizeBytes: PART,
      uploadUrlTtlSeconds: 60,
      playbackUrlTtlSeconds: 60,
    },
  );
  return { service, videos, channels, storage, queue };
}

const dto = {
  title: 'Title',
  filename: 'a.mp4',
  content_type: 'video/mp4',
  size_bytes: PART + 10,
};

describe('VideosService', () => {
  describe('createDraft', () => {
    it('retries with another public id on collision', async () => {
      const { service, videos, storage } = setup();
      const tried: string[] = [];
      videos.insert.mockImplementation((video: Video) => {
        tried.push(video.public_id);
        return tried.length === 1
          ? Promise.reject(uniqueViolation('public_id'))
          : Promise.resolve();
      });

      const { video, partCount } = await service.createDraft('user', dto);

      expect(tried).toHaveLength(2);
      expect(tried[0]).not.toBe(tried[1]);
      expect(video.public_id).toBe(tried[1]);
      expect(partCount).toBe(2);
      expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
    });

    it('discards the upload when the insert fails for another reason', async () => {
      const { service, videos, storage } = setup();
      const failure = uniqueViolation('id');
      videos.insert.mockRejectedValue(failure);

      await expect(service.createDraft('user', dto)).rejects.toBe(failure);

      expect(videos.insert).toHaveBeenCalledTimes(1);
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/source$/),
        'upload-id',
      );
    });

    it('keeps the original error when discarding the upload also fails', async () => {
      const { service, videos, storage } = setup();
      const failure = new Error('database down');
      videos.insert.mockRejectedValue(failure);
      storage.abortMultipartUpload.mockRejectedValue(new Error('storage down'));

      await expect(service.createDraft('user', dto)).rejects.toBe(failure);
    });

    it('does not open an upload for a user without a channel', async () => {
      const { service, channels, storage } = setup();
      channels.findByUserId.mockResolvedValue(null);

      await expect(service.createDraft('user', dto)).rejects.toThrow(
        ChannelNotFoundException,
      );
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
    });
  });

  describe('signPartUrls', () => {
    it('rejects videos the user does not own', async () => {
      const { service } = setup(null);
      await expect(service.signPartUrls('user', 'x', [1])).rejects.toThrow(
        VideoNotFoundException,
      );
    });

    it('rejects part numbers above the part count', async () => {
      const { service } = setup(makeVideo());
      await expect(service.signPartUrls('user', 'x', [2, 3])).rejects.toThrow(
        InvalidPartNumberException,
      );
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY, VideoStatus.ERROR])(
      'rejects a video in %s',
      async (status) => {
        const { service } = setup(makeVideo({ status, upload_id: null }));
        await expect(service.signPartUrls('user', 'x', [1])).rejects.toThrow(
          VideoUploadNotOpenException,
        );
      },
    );
  });

  describe('completeUpload', () => {
    it.each([
      ['no parts', []],
      ['a missing part', [{ partNumber: 1, etag: 'a', sizeBytes: PART }]],
      [
        'a gap in the numbers',
        [
          { partNumber: 1, etag: 'a', sizeBytes: PART },
          { partNumber: 3, etag: 'b', sizeBytes: 10 },
        ],
      ],
      [
        'a different total size',
        [
          { partNumber: 1, etag: 'a', sizeBytes: PART },
          { partNumber: 2, etag: 'b', sizeBytes: 11 },
        ],
      ],
    ])('keeps the draft with %s', async (_case, parts) => {
      const { service, storage, videos, queue } = setup(makeVideo());
      storage.listParts.mockResolvedValue(parts);

      await expect(service.completeUpload('user', 'x')).rejects.toThrow(
        VideoUploadIncompleteException,
      );
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videos.update).not.toHaveBeenCalled();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });

    it('rejects a closed upload that left no matching object', async () => {
      const { service, storage, videos } = setup(makeVideo());
      storage.listParts.mockResolvedValue(null);

      await expect(service.completeUpload('user', 'x')).rejects.toThrow(
        VideoUploadIncompleteException,
      );
      expect(videos.update).not.toHaveBeenCalled();
    });

    it.each([VideoStatus.READY, VideoStatus.ERROR])(
      'rejects a video already in %s',
      async (status) => {
        const { service, queue } = setup(makeVideo({ status }));

        await expect(service.completeUpload('user', 'x')).rejects.toThrow(
          VideoUploadNotOpenException,
        );
        expect(queue.enqueue).not.toHaveBeenCalled();
      },
    );
  });
});
