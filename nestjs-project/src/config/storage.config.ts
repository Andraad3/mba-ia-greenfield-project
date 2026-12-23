import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  /** Used by the API and the worker, inside the Compose network. */
  endpoint: process.env.S3_ENDPOINT || 'http://minio:9000',
  /** Used only to sign URLs that clients will call. */
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || 'http://localhost:9000',
  region: process.env.S3_REGION || 'us-east-1',
  bucket: process.env.S3_BUCKET || 'streamtube-videos',
  accessKey: process.env.S3_ACCESS_KEY || '',
  secretKey: process.env.S3_SECRET_KEY || '',
}));
