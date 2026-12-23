import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { createChannelFixture, videoFixture } from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videos = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannelFixture(dataSource);
  });

  it('should store a new video as draft', async () => {
    const { id } = await videos.save(videoFixture(channel.id));

    const found = await videos.findOneByOrFail({ id });

    expect(found.status).toBe(VideoStatus.DRAFT);
    expect(found.duration_seconds).toBeNull();
    expect(found.processing_error).toBeNull();
  });

  it('should reject a duplicated public_id', async () => {
    await videos.save(videoFixture(channel.id, { public_id: 'sameid_0001' }));

    await expect(
      videos.save(videoFixture(channel.id, { public_id: 'sameid_0001' })),
    ).rejects.toThrow(/duplicate key/);
  });

  it('should reject a channel that does not exist', async () => {
    await expect(videos.save(videoFixture(randomUUID()))).rejects.toThrow(
      /foreign key/,
    );
  });

  it('should read size_bytes back as a number above the int32 range', async () => {
    const tenGiB = 10 * 1024 ** 3;
    const { id } = await videos.save(
      videoFixture(channel.id, { size_bytes: tenGiB }),
    );

    const found = await videos.findOneByOrFail({ id });

    expect(found.size_bytes).toBe(tenGiB);
  });

  it('should not load upload_id by default', async () => {
    const { id } = await videos.save(
      videoFixture(channel.id, { upload_id: 'secret-upload' }),
    );

    const found = await videos.findOneByOrFail({ id });

    expect(found.upload_id).toBeUndefined();
  });

  it('should be reachable from its channel', async () => {
    await videos.save(videoFixture(channel.id, { title: 'From channel' }));

    const found = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(found.videos.map((video) => video.title)).toEqual(['From channel']);
  });
});
