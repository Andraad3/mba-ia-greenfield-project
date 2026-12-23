import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { putParts } from '../test/upload';
import { createChannelFixture } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import {
  VIDEO_PROCESSING_QUEUE,
  VideoProcessingQueue,
} from './video-processing.queue';
import {
  ProcessingQueueUnavailableException,
  VideoNotFoundException,
  VideoUploadIncompleteException,
} from './videos.exceptions';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const PART = 5 * 1024 * 1024;

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let producer: VideoProcessingQueue;
  let queue: Queue;
  let videos: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig, videoConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    producer = module.get(VideoProcessingQueue);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
    videos = module.get(DataSource).getRepository(Video);
  }, 30000);

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(module.get(DataSource));
    await queue.obliterate({ force: true });
    channel = await createChannelFixture(module.get(DataSource));
  });

  afterEach(() => jest.restoreAllMocks());

  async function createDraft(sizeBytes: number): Promise<Video> {
    const { video } = await service.createDraft(channel.user_id, {
      title: 'Title',
      filename: 'a.mp4',
      content_type: 'video/mp4',
      size_bytes: sizeBytes,
    });
    return video;
  }

  async function upload(video: Video, partNumbers: number[]): Promise<void> {
    const { urls } = await service.signPartUrls(
      channel.user_id,
      video.public_id,
      partNumbers,
    );
    await putParts(Buffer.alloc(video.size_bytes, 'v'), PART, urls);
  }

  const statusOf = async (video: Video) =>
    (await videos.findOneByOrFail({ id: video.id })).status;

  it('should store a draft in the channel of the user with an open upload', async () => {
    const draft = await createDraft(PART + 10);

    const stored = await videos.findOneByOrFail({ id: draft.id });
    const state = await service.getUploadState(
      channel.user_id,
      draft.public_id,
    );

    expect(stored.status).toBe(VideoStatus.DRAFT);
    expect(stored.channel_id).toBe(channel.id);
    expect(state).toMatchObject({ partCount: 2, uploadedParts: [] });
  });

  it('should list the parts already stored so an upload can resume', async () => {
    const draft = await createDraft(PART + 10);
    await upload(draft, [2]);

    const state = await service.getUploadState(
      channel.user_id,
      draft.public_id,
    );

    expect(state.uploadedParts).toEqual([2]);
  });

  it('should hide the draft from other users', async () => {
    const draft = await createDraft(10);
    const other = await createChannelFixture(module.get(DataSource));

    await expect(
      service.getUploadState(other.user_id, draft.public_id),
    ).rejects.toThrow(VideoNotFoundException);
    await expect(
      service.completeUpload(other.user_id, draft.public_id),
    ).rejects.toThrow(VideoNotFoundException);
  });

  it('should assemble the file, start processing and enqueue one job even when repeated', async () => {
    const draft = await createDraft(PART + 10);
    await upload(draft, [1, 2]);

    await service.completeUpload(channel.user_id, draft.public_id);
    await service.completeUpload(channel.user_id, draft.public_id);

    expect(await statusOf(draft)).toBe(VideoStatus.PROCESSING);
    expect(await storage.getObjectSize(draft.storage_key)).toBe(PART + 10);
    const jobs = await queue.getJobs();
    expect(jobs.map((job) => job.data)).toEqual([{ videoId: draft.id }]);
  });

  it('should accept simultaneous completions', async () => {
    const draft = await createDraft(10);
    await upload(draft, [1]);

    await Promise.all([
      service.completeUpload(channel.user_id, draft.public_id),
      service.completeUpload(channel.user_id, draft.public_id),
    ]);

    expect(await statusOf(draft)).toBe(VideoStatus.PROCESSING);
    expect(await queue.getJobs()).toHaveLength(1);
  });

  it('should keep the draft open when a part is missing', async () => {
    const draft = await createDraft(PART + 10);
    await upload(draft, [1]);

    await expect(
      service.completeUpload(channel.user_id, draft.public_id),
    ).rejects.toThrow(VideoUploadIncompleteException);

    expect(await statusOf(draft)).toBe(VideoStatus.DRAFT);
    await upload(draft, [2]);
    await service.completeUpload(channel.user_id, draft.public_id);
    expect(await statusOf(draft)).toBe(VideoStatus.PROCESSING);
  });

  it('should recover when the storage finished but the row was not updated', async () => {
    const draft = await createDraft(10);
    await upload(draft, [1]);
    jest
      .spyOn(Repository.prototype, 'update')
      .mockRejectedValueOnce(new Error('database down'));

    await expect(
      service.completeUpload(channel.user_id, draft.public_id),
    ).rejects.toThrow('database down');
    expect(await statusOf(draft)).toBe(VideoStatus.DRAFT);

    await service.completeUpload(channel.user_id, draft.public_id);
    expect(await statusOf(draft)).toBe(VideoStatus.PROCESSING);
    expect(await queue.getJobs()).toHaveLength(1);
  });

  it('should enqueue on retry after the queue was unavailable', async () => {
    const draft = await createDraft(10);
    await upload(draft, [1]);
    jest
      .spyOn(producer, 'enqueue')
      .mockRejectedValueOnce(new ProcessingQueueUnavailableException());

    await expect(
      service.completeUpload(channel.user_id, draft.public_id),
    ).rejects.toThrow(ProcessingQueueUnavailableException);
    expect(await queue.getJobs()).toHaveLength(0);

    await service.completeUpload(channel.user_id, draft.public_id);
    expect(await queue.getJobs()).toHaveLength(1);
  });
});
