import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  ListMultipartUploadsCommand,
  type S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsModule } from '../channels/channels.module';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import workerConfig from '../config/worker.config';
import { STORAGE_S3_CLIENT } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  clearTestBucket,
  createTestS3Client,
  ensureTestBucket,
  sendPresignedRequest,
  TEST_BUCKET,
  UNREACHABLE_S3_ENDPOINT,
} from '../test/storage';
import { User } from '../users/entities/user.entity';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import {
  StorageUnavailableException,
  UploadExpiredException,
  VideoNotInUploadException,
} from './exceptions/video.exceptions';
import { VideoStateModule } from './video-state.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

/**
 * `VideosService` against the real Postgres and the MinIO test bucket.
 * `internalClient` replaces the internal S3 client (storage-down scenarios).
 */
async function createVideosServiceModule(
  internalClient?: S3Client,
): Promise<TestingModule> {
  let builder = Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        load: [storageConfig, workerConfig],
      }),
      TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
      VideoStateModule,
      ChannelsModule,
      StorageModule,
    ],
    providers: [VideosService],
  })
    .overrideProvider(storageConfig.KEY)
    .useValue({ ...storageConfig(), bucket: TEST_BUCKET });
  if (internalClient) {
    builder = builder
      .overrideProvider(STORAGE_S3_CLIENT.INTERNAL)
      .useValue(internalClient);
  }
  return builder.compile();
}

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let dataSource: DataSource;
  let s3: S3Client;
  let userCounter = 0;

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    module = await createVideosServiceModule();
    service = module.get(VideosService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await clearTestBucket(s3);
    await cleanAllTables(dataSource);
    await module.close();
    s3.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await clearTestBucket(s3);
  });

  async function createUserWithChannel(): Promise<User> {
    const n = ++userCounter;
    const user = await dataSource.getRepository(User).save({
      email: `videos_svc_${n}@example.com`,
      password: 'hashed',
    });
    await dataSource.getRepository(Channel).save({
      name: `Channel ${n}`,
      nickname: `videos-svc-${n}`,
      user_id: user.id,
    });
    return user;
  }

  async function openUploadsFor(key: string): Promise<string[]> {
    const page = await s3.send(
      new ListMultipartUploadsCommand({ Bucket: TEST_BUCKET, Prefix: key }),
    );
    return (page.Uploads ?? [])
      .filter((u) => u.Key === key)
      .map((u) => u.UploadId as string);
  }

  describe('initiate', () => {
    it('should persist a draft row whose upload_id is an open multipart in the bucket', async () => {
      const user = await createUserWithChannel();

      const result = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 134217729,
      });

      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: result.video.id });
      expect(row).toMatchObject({
        slug: result.video.slug,
        processing_status: VideoProcessingStatus.DRAFT,
        declared_size_bytes: 134217729,
        size_bytes: null,
        original_key: `videos/${row.id}/original`,
      });
      expect(await openUploadsFor(row.original_key)).toEqual([row.upload_id]);
    });
  });

  describe('listUploadedParts', () => {
    let user: User;
    let row: Video;

    beforeEach(async () => {
      user = await createUserWithChannel();
      const { video } = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 134217729,
      });
      row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: video.id });
    });

    async function uploadPart(
      partNumber: number,
      body: Buffer,
    ): Promise<string> {
      const output = await s3.send(
        new UploadPartCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
          PartNumber: partNumber,
          Body: body,
        }),
      );
      return output.ETag as string;
    }

    it('should list the parts stored in MinIO with etag and size', async () => {
      const etag1 = await uploadPart(1, Buffer.alloc(1024, 1));
      const etag2 = await uploadPart(2, Buffer.alloc(512, 2));

      const parts = await service.listUploadedParts(user.id, row.slug);

      expect(parts).toEqual([
        { partNumber: 1, etag: etag1, sizeBytes: 1024 },
        { partNumber: 2, etag: etag2, sizeBytes: 512 },
      ]);
    });

    it('should throw UploadExpiredException for an aborted upload and keep the video draft', async () => {
      await s3.send(
        new AbortMultipartUploadCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
        }),
      );

      await expect(
        service.listUploadedParts(user.id, row.slug),
      ).rejects.toBeInstanceOf(UploadExpiredException);
      const reloaded = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: row.id });
      expect(reloaded.processing_status).toBe(VideoProcessingStatus.DRAFT);
    });

    it('should throw VideoNotInUploadException for an upload already completed in storage', async () => {
      const etag = await uploadPart(1, Buffer.alloc(1024, 1));
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: TEST_BUCKET,
          Key: row.original_key,
          UploadId: row.upload_id,
          MultipartUpload: { Parts: [{ PartNumber: 1, ETag: etag }] },
        }),
      );

      await expect(
        service.listUploadedParts(user.id, row.slug),
      ).rejects.toBeInstanceOf(VideoNotInUploadException);
    });
  });

  describe('getPartUrls', () => {
    it('should emit a public URL whose PUT stores the part in MinIO', async () => {
      const user = await createUserWithChannel();
      const { video } = await service.initiate(user.id, {
        title: 'Meu vídeo',
        fileName: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 134217729,
      });

      const { parts } = await service.getPartUrls(user.id, video.slug, [1]);
      const put = await sendPresignedRequest(parts[0].url, {
        method: 'PUT',
        body: Buffer.alloc(4096, 7),
      });

      expect(new URL(parts[0].url).origin).toBe(
        new URL(process.env.S3_PUBLIC_ENDPOINT as string).origin,
      );
      expect(put.status).toBe(200);
      await expect(
        service.listUploadedParts(user.id, video.slug),
      ).resolves.toEqual([
        { partNumber: 1, etag: put.headers.etag, sizeBytes: 4096 },
      ]);
    });
  });

  describe('with the storage unreachable', () => {
    let downModule: TestingModule;
    let downService: VideosService;
    let unreachable: S3Client;

    beforeAll(async () => {
      unreachable = createTestS3Client(UNREACHABLE_S3_ENDPOINT);
      downModule = await createVideosServiceModule(unreachable);
      downService = downModule.get(VideosService);
    });

    afterAll(async () => {
      await downModule.close();
    });

    it('should throw StorageUnavailableException and create no row', async () => {
      const user = await createUserWithChannel();

      await expect(
        downService.initiate(user.id, {
          title: 'Meu vídeo',
          fileName: 'a.mp4',
          contentType: 'video/mp4',
          sizeBytes: 1000,
        }),
      ).rejects.toBeInstanceOf(StorageUnavailableException);
      expect(await dataSource.getRepository(Video).count()).toBe(0);
    }, 30000);
  });
});
