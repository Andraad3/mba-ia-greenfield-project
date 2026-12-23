import { S3Client } from '@aws-sdk/client-s3';
import { Module, type Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { INTERNAL_S3_CLIENT, PUBLIC_S3_CLIENT } from './storage.constants';
import { StorageService } from './storage.service';

function s3ClientProvider(
  token: symbol,
  endpointKey: 'endpoint' | 'publicEndpoint',
): Provider {
  return {
    provide: token,
    inject: [storageConfig.KEY],
    useFactory: (config: ConfigType<typeof storageConfig>) =>
      new S3Client({
        endpoint: config[endpointKey],
        region: config.region,
        credentials: {
          accessKeyId: config.accessKey,
          secretAccessKey: config.secretKey,
        },
        forcePathStyle: true,
        // Otherwise signed part URLs demand a checksum the client cannot send
        requestChecksumCalculation: 'WHEN_REQUIRED',
      }),
  };
}

@Module({
  providers: [
    s3ClientProvider(INTERNAL_S3_CLIENT, 'endpoint'),
    s3ClientProvider(PUBLIC_S3_CLIENT, 'publicEndpoint'),
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
