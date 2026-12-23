import { randomBytes } from 'node:crypto';
import type { DataSource, DeepPartial } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import type { Video } from '../videos/entities/video.entity';

export async function createChannelFixture(
  dataSource: DataSource,
): Promise<Channel> {
  const handle = `owner_${randomBytes(6).toString('hex')}`;
  const user = await dataSource
    .getRepository(User)
    .save({ email: `${handle}@example.com`, password: 'hashed' });
  return dataSource
    .getRepository(Channel)
    .save({ name: handle, nickname: handle, user_id: user.id });
}

export function videoFixture(
  channelId: string,
  overrides: DeepPartial<Video> = {},
): DeepPartial<Video> {
  const publicId = randomBytes(8).toString('base64url');
  return {
    public_id: publicId,
    channel_id: channelId,
    title: 'Sample video',
    original_filename: 'sample.mp4',
    content_type: 'video/mp4',
    size_bytes: 1024,
    part_size_bytes: 5 * 1024 * 1024,
    storage_key: `videos/${publicId}/source`,
    ...overrides,
  };
}
