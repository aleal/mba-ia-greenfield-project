import {
  GetObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import workerConfig from '../config/worker.config';
import { STORAGE_S3_CLIENT } from './storage.constants';
import { mapS3Error } from './storage.errors';

export interface PresignedPartUrl {
  partNumber: number;
  url: string;
}

export interface PresignedUploadParts {
  parts: PresignedPartUrl[];
  expiresAt: Date;
}

export interface PresignedUrl {
  url: string;
  expiresAt: Date;
}

export interface DeliveryOptions {
  /** When set, the URL forces a download as `attachment; filename="…"`. */
  downloadFilename?: string;
}

/**
 * Presigned URLs. Client-facing URLs (upload parts, delivery) are signed with
 * the PUBLIC client so their host is `S3_PUBLIC_ENDPOINT`; the internal read
 * URL (worker input for ffprobe/ffmpeg) uses the INTERNAL client and is never
 * handed to a client.
 */
@Injectable()
export class StoragePresignerService {
  constructor(
    @Inject(STORAGE_S3_CLIENT.PUBLIC) private readonly publicClient: S3Client,
    @Inject(STORAGE_S3_CLIENT.INTERNAL)
    private readonly internalClient: S3Client,
    @Inject(storageConfig.KEY)
    private readonly storage: ConfigType<typeof storageConfig>,
    @Inject(workerConfig.KEY)
    private readonly worker: ConfigType<typeof workerConfig>,
  ) {}

  async presignUploadParts(
    key: string,
    uploadId: string,
    partNumbers: number[],
  ): Promise<PresignedUploadParts> {
    const ttl = this.storage.uploadPartUrlTtlSeconds;
    const signingDate = new Date();
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.sign(() =>
          getSignedUrl(
            this.publicClient,
            new UploadPartCommand({
              Bucket: this.storage.bucket,
              Key: key,
              UploadId: uploadId,
              PartNumber: partNumber,
            }),
            { expiresIn: ttl, signingDate },
          ),
        ),
      })),
    );
    return { parts, expiresAt: expiresAt(signingDate, ttl) };
  }

  async presignDelivery(
    key: string,
    options: DeliveryOptions = {},
  ): Promise<PresignedUrl> {
    const ttl = this.storage.deliveryUrlTtlSeconds;
    const signingDate = new Date();
    const url = await this.sign(() =>
      getSignedUrl(
        this.publicClient,
        new GetObjectCommand({
          Bucket: this.storage.bucket,
          Key: key,
          ...(options.downloadFilename !== undefined && {
            ResponseContentDisposition: `attachment; filename="${options.downloadFilename}"`,
          }),
        }),
        { expiresIn: ttl, signingDate },
      ),
    );
    return { url, expiresAt: expiresAt(signingDate, ttl) };
  }

  /** Worker-only read URL on `S3_ENDPOINT`; never returned to a client. */
  async presignInternalRead(key: string): Promise<PresignedUrl> {
    const ttl = this.worker.inputUrlTtlSeconds;
    const signingDate = new Date();
    const url = await this.sign(() =>
      getSignedUrl(
        this.internalClient,
        new GetObjectCommand({ Bucket: this.storage.bucket, Key: key }),
        { expiresIn: ttl, signingDate },
      ),
    );
    return { url, expiresAt: expiresAt(signingDate, ttl) };
  }

  private async sign(presign: () => Promise<string>): Promise<string> {
    try {
      return await presign();
    } catch (error) {
      throw mapS3Error(error);
    }
  }
}

function expiresAt(signingDate: Date, ttlSeconds: number): Date {
  return new Date(signingDate.getTime() + ttlSeconds * 1000);
}
