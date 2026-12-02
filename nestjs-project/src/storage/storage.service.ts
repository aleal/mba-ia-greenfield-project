import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { Inject, Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import {
  LIST_PARTS_PAGE_SIZE,
  OUTPUT_UPLOAD,
  STORAGE_S3_CLIENT,
} from './storage.constants';
import { mapS3Error } from './storage.errors';

export interface UploadedPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export interface ObjectHead {
  sizeBytes: number;
}

/**
 * S3 operations through the internal client. Every SDK failure is rethrown as
 * a typed storage error (see `mapS3Error`).
 */
@Injectable()
export class StorageService {
  constructor(
    @Inject(STORAGE_S3_CLIENT.INTERNAL) private readonly client: S3Client,
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const output = await this.run(() =>
      this.client.send(
        new CreateMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          ContentType: contentType,
        }),
      ),
    );
    return output.UploadId as string;
  }

  /** Every uploaded part, aggregating all `ListParts` pages. */
  async listParts(
    key: string,
    uploadId: string,
    pageSize: number = LIST_PARTS_PAGE_SIZE,
  ): Promise<UploadedPart[]> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    do {
      const page = await this.run(() =>
        this.client.send(
          new ListPartsCommand({
            Bucket: this.config.bucket,
            Key: key,
            UploadId: uploadId,
            MaxParts: pageSize,
            PartNumberMarker: marker,
          }),
        ),
      );
      for (const part of page.Parts ?? []) {
        parts.push({
          partNumber: part.PartNumber as number,
          etag: part.ETag as string,
          sizeBytes: part.Size as number,
        });
      }
      marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
    } while (marker);
    return parts;
  }

  /**
   * Cheap existence check of a multipart upload (`ListParts` with one part).
   * Fails with `MultipartUploadNotFoundError` when the upload is gone.
   */
  async probeUpload(key: string, uploadId: string): Promise<void> {
    await this.run(() =>
      this.client.send(
        new ListPartsCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: uploadId,
          MaxParts: 1,
        }),
      ),
    );
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: CompletedPart[],
  ): Promise<void> {
    await this.run(() =>
      this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map((part) => ({
              PartNumber: part.partNumber,
              ETag: part.etag,
            })),
          },
        }),
      ),
    );
  }

  /** Fails with `StorageObjectNotFoundError` when the key does not exist. */
  async headObject(key: string): Promise<ObjectHead> {
    const output = await this.run(() =>
      this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }),
      ),
    );
    return { sizeBytes: output.ContentLength as number };
  }

  /** Bytes `start..end` (inclusive), e.g. `readRange(key, 0, 4095)`. */
  async readRange(key: string, start: number, end: number): Promise<Buffer> {
    return this.run(async () => {
      const output = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Range: `bytes=${start}-${end}`,
        }),
      );
      const bytes = await output.Body!.transformToByteArray();
      return Buffer.from(bytes);
    });
  }

  async deleteObject(key: string): Promise<void> {
    await this.run(() =>
      this.client.send(
        new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }),
      ),
    );
  }

  /**
   * Streams a local file to `key` (worker outputs). Small files go up as a
   * single PutObject, large ones as a multipart upload that is aborted on
   * failure (`leavePartsOnError: false`).
   */
  async uploadFile(
    key: string,
    filePath: string,
    contentType: string,
  ): Promise<void> {
    await this.run(async () => {
      const { size } = await stat(filePath);
      const upload = new Upload({
        client: this.client,
        params: {
          Bucket: this.config.bucket,
          Key: key,
          Body: createReadStream(filePath),
          ContentType: contentType,
          ContentLength: size,
        },
        partSize: OUTPUT_UPLOAD.PART_SIZE_BYTES,
        queueSize: OUTPUT_UPLOAD.QUEUE_SIZE,
        leavePartsOnError: false,
      });
      await upload.done();
    });
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw mapS3Error(error);
    }
  }
}
