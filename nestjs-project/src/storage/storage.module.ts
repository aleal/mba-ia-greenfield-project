import { S3Client } from '@aws-sdk/client-s3';
import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { STORAGE_S3_CLIENT } from './storage.constants';
import { StoragePresignerService } from './storage-presigner.service';
import { StorageService } from './storage.service';

function createS3Client(
  config: ConfigType<typeof storageConfig>,
  endpoint: string,
): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

@Module({
  providers: [
    {
      provide: STORAGE_S3_CLIENT.INTERNAL,
      inject: [storageConfig.KEY],
      useFactory: (config: ConfigType<typeof storageConfig>) =>
        createS3Client(config, config.endpoint),
    },
    {
      provide: STORAGE_S3_CLIENT.PUBLIC,
      inject: [storageConfig.KEY],
      useFactory: (config: ConfigType<typeof storageConfig>) =>
        createS3Client(config, config.publicEndpoint),
    },
    StorageService,
    StoragePresignerService,
  ],
  exports: [StorageService, StoragePresignerService],
})
export class StorageModule implements OnApplicationShutdown {
  constructor(
    @Inject(STORAGE_S3_CLIENT.INTERNAL) private readonly internal: S3Client,
    @Inject(STORAGE_S3_CLIENT.PUBLIC) private readonly publicClient: S3Client,
  ) {}

  /** Releases the keep-alive sockets of both clients. */
  onApplicationShutdown(): void {
    this.internal.destroy();
    this.publicClient.destroy();
  }
}
