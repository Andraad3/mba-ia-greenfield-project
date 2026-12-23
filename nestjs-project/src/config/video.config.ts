import { registerAs } from '@nestjs/config';

const MIB = 1024 * 1024;

export default registerAs('video', () => ({
  uploadPartSizeBytes: parseInt(
    process.env.UPLOAD_PART_SIZE_BYTES || String(64 * MIB),
    10,
  ),
  uploadUrlTtlSeconds: parseInt(
    process.env.UPLOAD_URL_TTL_SECONDS || '3600',
    10,
  ),
  /** Players keep requesting ranges on the same URL during a session. */
  playbackUrlTtlSeconds: parseInt(
    process.env.PLAYBACK_URL_TTL_SECONDS || '21600',
    10,
  ),
}));
