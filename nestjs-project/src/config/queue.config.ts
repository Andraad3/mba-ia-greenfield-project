import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  /** Isolates environments sharing the same Redis (e.g. tests and dev). */
  prefix: process.env.QUEUE_PREFIX || 'streamtube',
}));
