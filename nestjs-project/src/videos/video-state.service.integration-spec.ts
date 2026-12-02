import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import {
  Video,
  VideoProcessingErrorCode,
  VideoProcessingStatus,
} from './entities/video.entity';
import { VideoSlugConflictError } from './video-state.errors';
import {
  type CreateDraftInput,
  type VideoReadyMetadata,
  VideoStateService,
} from './video-state.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

const METADATA: VideoReadyMetadata = {
  durationSeconds: 2,
  width: 320,
  height: 180,
  videoCodec: 'h264',
  audioCodec: null,
  containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
  bitRate: null,
};

describe('VideoStateService (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let service: VideoStateService;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
    service = new VideoStateService(videoRepository);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  let counter = 0;
  async function createChannel(): Promise<Channel> {
    const n = ++counter;
    const user = await dataSource.getRepository(User).save({
      email: `video_state_${n}@example.com`,
      password: 'hashed',
    });
    return dataSource.getRepository(Channel).save({
      name: `Channel ${n}`,
      nickname: `video-state-${n}`,
      user_id: user.id,
    });
  }

  function draftInput(
    overrides: Partial<CreateDraftInput> = {},
  ): CreateDraftInput {
    const id = overrides.id ?? randomUUID();
    return {
      id,
      slug: randomUUID().replace(/-/g, '').slice(0, 11),
      channelId: channel.id,
      title: 'My video',
      uploadId: 'upload-id',
      declaredSizeBytes: 134217729,
      originalKey: `videos/${id}/original`,
      ...overrides,
    };
  }

  async function videoIn(
    status: VideoProcessingStatus,
    fields: Partial<Video> = {},
  ): Promise<Video> {
    const draft = await service.createDraft(draftInput());
    await videoRepository.update(draft.id, {
      processing_status: status,
      ...fields,
    });
    return videoRepository.findOneByOrFail({ id: draft.id });
  }

  async function reload(id: string): Promise<Video> {
    return videoRepository.findOneByOrFail({ id });
  }

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannel();
  });

  describe('createDraft', () => {
    it('should insert a draft row with the given id and a null size_bytes', async () => {
      const input = draftInput();

      const video = await service.createDraft(input);

      expect(video).toMatchObject({
        id: input.id,
        slug: input.slug,
        channel_id: channel.id,
        processing_status: VideoProcessingStatus.DRAFT,
        processing_attempt: 0,
        declared_size_bytes: input.declaredSizeBytes,
        size_bytes: null,
        original_key: input.originalKey,
        upload_id: input.uploadId,
      });
    });

    it('should throw VideoSlugConflictError on a slug collision and accept the same id with a new slug', async () => {
      const existing = await service.createDraft(draftInput());
      const input = draftInput({ slug: existing.slug });

      await expect(service.createDraft(input)).rejects.toBeInstanceOf(
        VideoSlugConflictError,
      );
      const retried = await service.createDraft({
        ...input,
        slug: 'otherSlug01',
      });

      expect(retried.id).toBe(input.id);
    });
  });

  describe('findById / findOwnedBySlug', () => {
    it('should find the video by id', async () => {
      const video = await service.createDraft(draftInput());

      await expect(service.findById(video.id)).resolves.toMatchObject({
        id: video.id,
      });
    });

    it('should find the video by slug within its channel', async () => {
      const video = await service.createDraft(draftInput());

      await expect(
        service.findOwnedBySlug(channel.id, video.slug),
      ).resolves.toMatchObject({ id: video.id });
    });

    it('should return null for a slug owned by another channel', async () => {
      const video = await service.createDraft(draftInput());
      const otherChannel = await createChannel();

      await expect(
        service.findOwnedBySlug(otherChannel.id, video.slug),
      ).resolves.toBeNull();
    });
  });

  describe('startProcessingFromDraft (transition 1)', () => {
    it('should move a draft to processing with attempt 1, the real size and no error code', async () => {
      const video = await service.createDraft(draftInput());

      const attempt = await service.startProcessingFromDraft(video.id, 1000);

      expect(attempt).toBe(1);
      expect(await reload(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.PROCESSING,
        processing_attempt: 1,
        size_bytes: 1000,
        processing_error_code: null,
      });
    });

    it.each([
      VideoProcessingStatus.PROCESSING,
      VideoProcessingStatus.READY,
      VideoProcessingStatus.FAILED,
    ])('should return null and leave a %s video untouched', async (status) => {
      const video = await videoIn(status);

      await expect(
        service.startProcessingFromDraft(video.id, 1000),
      ).resolves.toBeNull();
      expect(await reload(video.id)).toEqual(video);
    });

    it('should let exactly one of two concurrent calls win', async () => {
      const video = await service.createDraft(draftInput());

      const results = await Promise.all([
        service.startProcessingFromDraft(video.id, 1000),
        service.startProcessingFromDraft(video.id, 1000),
      ]);

      expect(results.filter((r) => r === 1)).toHaveLength(1);
      expect(results.filter((r) => r === null)).toHaveLength(1);
      expect((await reload(video.id)).processing_attempt).toBe(1);
    });
  });

  describe('rejectDraft (transition 2)', () => {
    it('should move a draft to failed with the code and the real size', async () => {
      const video = await service.createDraft(draftInput());

      await expect(
        service.rejectDraft(
          video.id,
          VideoProcessingErrorCode.INVALID_SIZE,
          999,
        ),
      ).resolves.toBe(true);
      expect(await reload(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: VideoProcessingErrorCode.INVALID_SIZE,
        size_bytes: 999,
        processing_attempt: 0,
      });
    });

    it('should return false and leave a non-draft video untouched', async () => {
      const video = await videoIn(VideoProcessingStatus.PROCESSING);

      await expect(
        service.rejectDraft(
          video.id,
          VideoProcessingErrorCode.INVALID_CONTENT,
          999,
        ),
      ).resolves.toBe(false);
      expect(await reload(video.id)).toEqual(video);
    });
  });

  describe('markReady (transition 3)', () => {
    it('should move processing to ready with metadata and keys for the current attempt', async () => {
      const video = await videoIn(VideoProcessingStatus.PROCESSING, {
        processing_attempt: 2,
      });

      await expect(
        service.markReady(video.id, 2, METADATA, {
          playbackKey: `videos/${video.id}/playback.mp4`,
          thumbnailKey: `videos/${video.id}/thumbnail.jpg`,
        }),
      ).resolves.toBe(true);
      expect(await reload(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.READY,
        duration_seconds: 2,
        width: 320,
        height: 180,
        video_codec: 'h264',
        audio_codec: null,
        container_format: 'mov,mp4,m4a,3gp,3g2,mj2',
        bit_rate: null,
        playback_key: `videos/${video.id}/playback.mp4`,
        thumbnail_key: `videos/${video.id}/thumbnail.jpg`,
      });
    });

    it('should return false and change nothing for a stale attempt', async () => {
      const video = await videoIn(VideoProcessingStatus.PROCESSING, {
        processing_attempt: 2,
      });

      await expect(
        service.markReady(video.id, 1, METADATA, {
          playbackKey: 'p',
          thumbnailKey: 't',
        }),
      ).resolves.toBe(false);
      expect(await reload(video.id)).toEqual(video);
    });

    it('should return false for a video that is no longer processing', async () => {
      const video = await videoIn(VideoProcessingStatus.FAILED, {
        processing_attempt: 1,
        processing_error_code: VideoProcessingErrorCode.PROCESSING_ERROR,
      });

      await expect(
        service.markReady(video.id, 1, METADATA, {
          playbackKey: 'p',
          thumbnailKey: 't',
        }),
      ).resolves.toBe(false);
      expect(await reload(video.id)).toEqual(video);
    });
  });

  describe('markFailed (transition 4, worker)', () => {
    it('should move processing to failed with the code for the current attempt', async () => {
      const video = await videoIn(VideoProcessingStatus.PROCESSING, {
        processing_attempt: 1,
      });

      await expect(
        service.markFailed(
          video.id,
          1,
          VideoProcessingErrorCode.NO_VIDEO_STREAM,
        ),
      ).resolves.toBe(true);
      expect(await reload(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: VideoProcessingErrorCode.NO_VIDEO_STREAM,
        processing_attempt: 1,
      });
    });

    it('should return false and change nothing for a stale attempt', async () => {
      const video = await videoIn(VideoProcessingStatus.PROCESSING, {
        processing_attempt: 2,
      });

      await expect(
        service.markFailed(
          video.id,
          1,
          VideoProcessingErrorCode.PROCESSING_ERROR,
        ),
      ).resolves.toBe(false);
      expect(await reload(video.id)).toEqual(video);
    });
  });

  describe('compensateEnqueueFailure (transition 4, API)', () => {
    it('should move processing to failed + PROCESSING_ERROR keeping the attempt', async () => {
      const video = await videoIn(VideoProcessingStatus.PROCESSING, {
        processing_attempt: 3,
      });

      await expect(service.compensateEnqueueFailure(video.id)).resolves.toBe(
        true,
      );
      expect(await reload(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.FAILED,
        processing_error_code: VideoProcessingErrorCode.PROCESSING_ERROR,
        processing_attempt: 3,
      });
    });

    it('should return false for a video that is not processing', async () => {
      const video = await videoIn(VideoProcessingStatus.READY);

      await expect(service.compensateEnqueueFailure(video.id)).resolves.toBe(
        false,
      );
      expect(await reload(video.id)).toEqual(video);
    });
  });

  describe('startReprocessing (transition 5)', () => {
    it('should move failed + PROCESSING_ERROR to processing, clear the code and increment the attempt', async () => {
      const video = await videoIn(VideoProcessingStatus.FAILED, {
        processing_attempt: 1,
        processing_error_code: VideoProcessingErrorCode.PROCESSING_ERROR,
      });

      await expect(service.startReprocessing(video.id)).resolves.toBe(2);
      expect(await reload(video.id)).toMatchObject({
        processing_status: VideoProcessingStatus.PROCESSING,
        processing_error_code: null,
        processing_attempt: 2,
      });
    });

    it('should return null and leave a failed + INVALID_CONTENT video untouched', async () => {
      const video = await videoIn(VideoProcessingStatus.FAILED, {
        processing_error_code: VideoProcessingErrorCode.INVALID_CONTENT,
      });

      await expect(service.startReprocessing(video.id)).resolves.toBeNull();
      expect(await reload(video.id)).toEqual(video);
    });

    it('should return null for a ready video', async () => {
      const video = await videoIn(VideoProcessingStatus.READY);

      await expect(service.startReprocessing(video.id)).resolves.toBeNull();
      expect(await reload(video.id)).toEqual(video);
    });

    it('should let exactly one of two concurrent calls win', async () => {
      const video = await videoIn(VideoProcessingStatus.FAILED, {
        processing_attempt: 1,
        processing_error_code: VideoProcessingErrorCode.PROCESSING_ERROR,
      });

      const results = await Promise.all([
        service.startReprocessing(video.id),
        service.startReprocessing(video.id),
      ]);

      expect(results.filter((r) => r === 2)).toHaveLength(1);
      expect(results.filter((r) => r === null)).toHaveLength(1);
    });
  });
});
