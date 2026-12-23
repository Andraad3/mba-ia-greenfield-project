import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { DataSource, type DeepPartial, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { sampleVideo } from '../test/media-samples';
import { createChannelFixture, videoFixture } from '../test/video-fixtures';
import { waitFor } from '../test/wait-for';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
  VideoProcessingQueue,
} from '../videos/video-processing.queue';
import { VideoProcessingService } from './video-processing.service';
import { WorkerModule } from './worker.module';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('WorkerModule (integration)', () => {
  let module: TestingModule;
  let queue: Queue;
  let videos: Repository<Video>;
  let storage: StorageService;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    // The worker does not create tables; the test database may still be empty
    const schema = await createTestDataSource(ALL_ENTITIES).initialize();
    await schema.destroy();
    const { host, port, prefix } = queueConfig();
    queue = new Queue(VIDEO_PROCESSING_QUEUE, {
      connection: { host, port },
      prefix,
    });
    await queue.obliterate({ force: true });
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await module.init();
    videos = module.get(DataSource).getRepository(Video);
    storage = module.get(StorageService);
  }, 30000);

  afterAll(async () => {
    await module.close();
    await queue.obliterate({ force: true });
    await queue.close();
  });

  beforeEach(() => cleanAllTables(module.get(DataSource)));

  async function storeVideo(
    content: Buffer,
    overrides: DeepPartial<Video> = {},
  ): Promise<Video> {
    const channel = await createChannelFixture(module.get(DataSource));
    const fixture = videoFixture(channel.id, {
      status: VideoStatus.PROCESSING,
      size_bytes: content.length,
      ...overrides,
    });
    await storage.putObject(fixture.storage_key!, content, 'video/mp4');
    return videos.save(videos.create(fixture));
  }

  async function processThroughQueue(video: Video): Promise<Video> {
    await new VideoProcessingQueue(queue).enqueue(video.id);
    return waitFor(async () => {
      const current = await videos.findOneByOrFail({ id: video.id });
      return current.status === VideoStatus.PROCESSING ? null : current;
    });
  }

  it('should take a queued video to ready with metadata and a thumbnail', async () => {
    const video = await processThroughQueue(await storeVideo(sampleVideo()));

    expect(video.status).toBe(VideoStatus.READY);
    expect(video.duration_seconds).toBeCloseTo(2, 0);
    expect(video.metadata).toMatchObject({ width: 320, height: 240 });
    expect(await storage.getObjectSize(video.thumbnail_key!)).toBeGreaterThan(
      0,
    );
  }, 20000);

  it('should take a file that is not a video to error in one attempt', async () => {
    const video = await processThroughQueue(
      await storeVideo(Buffer.from('not a video '.repeat(100))),
    );

    expect(video.status).toBe(VideoStatus.ERROR);
    expect(video.processing_error).toBe('INVALID_MEDIA');
    const job = await waitFor(async () => {
      const current = await queue.getJob(video.id);
      return (await current?.isFailed()) ? current : null;
    });
    expect(job?.attemptsMade).toBe(1);
  }, 20000);

  it('should record the failure when the attempts run out', async () => {
    const video = await storeVideo(sampleVideo());
    await videos.update(video.id, { storage_key: 'tests/missing' });

    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      { jobId: video.id, attempts: 1 },
    );

    const failed = await waitFor(async () => {
      const current = await videos.findOneByOrFail({ id: video.id });
      return current.status === VideoStatus.ERROR ? current : null;
    });
    expect(failed.processing_error).toBe('PROCESSING_FAILED');
  }, 20000);

  it('should leave a settled video untouched when delivered again', async () => {
    const video = await storeVideo(sampleVideo(), {
      status: VideoStatus.READY,
      duration_seconds: 42,
    });

    await module.get(VideoProcessingService).process(video.id);

    const after = await videos.findOneByOrFail({ id: video.id });
    expect(after.duration_seconds).toBe(42);
    expect(after.thumbnail_key).toBeNull();
    expect(after.updated_at).toEqual(video.updated_at);
  });

  it('should ignore a video that no longer exists', async () => {
    await expect(
      module
        .get(VideoProcessingService)
        .process('00000000-0000-4000-8000-000000000000'),
    ).resolves.toBeUndefined();
  });
});
