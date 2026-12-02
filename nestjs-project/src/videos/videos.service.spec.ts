import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ChannelsService } from '../channels/channels.service';
import type { Channel } from '../channels/entities/channel.entity';
import {
  MultipartUploadNotFoundError,
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from '../storage/storage.errors';
import {
  type PresignedUploadParts,
  StoragePresignerService,
} from '../storage/storage-presigner.service';
import {
  type ObjectHead,
  StorageService,
  type UploadedPart,
} from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { type Video, VideoProcessingStatus } from './entities/video.entity';
import {
  StorageUnavailableException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotInUploadException,
} from './exceptions/video.exceptions';
import { VideoSlugConflictError } from './video-state.errors';
import {
  type CreateDraftInput,
  VideoStateService,
} from './video-state.service';
import { VideosService } from './videos.service';

const USER_ID = 'user-1';
const CHANNEL = { id: 'channel-1' } as Channel;

function createDto(overrides: Partial<CreateVideoDto> = {}): CreateVideoDto {
  return {
    title: 'Meu vídeo',
    fileName: 'a.mp4',
    contentType: 'video/mp4',
    sizeBytes: 134217729,
    ...overrides,
  };
}

function videoFrom(input: CreateDraftInput): Video {
  return {
    id: input.id,
    slug: input.slug,
    channel_id: input.channelId,
    title: input.title,
    processing_status: VideoProcessingStatus.DRAFT,
    processing_error_code: null,
    processing_attempt: 0,
    upload_id: input.uploadId,
    declared_size_bytes: input.declaredSizeBytes,
    size_bytes: null,
    original_key: input.originalKey,
    created_at: new Date(),
    updated_at: new Date(),
  } as Video;
}

describe('VideosService', () => {
  let service: VideosService;
  let channelsService: { findByUserId: jest.Mock };
  let videoState: {
    createDraft: jest.Mock<Promise<Video>, [CreateDraftInput]>;
    findOwnedBySlug: jest.Mock<Promise<Video | null>, [string, string]>;
    findById: jest.Mock<Promise<Video | null>, [string]>;
  };
  let storage: {
    createMultipartUpload: jest.Mock<Promise<string>, [string, string]>;
    listParts: jest.Mock<Promise<UploadedPart[]>, [string, string]>;
    headObject: jest.Mock<Promise<ObjectHead>, [string]>;
    probeUpload: jest.Mock<Promise<void>, [string, string]>;
  };
  let presigner: {
    presignUploadParts: jest.Mock<
      Promise<PresignedUploadParts>,
      [string, string, number[]]
    >;
  };

  beforeEach(async () => {
    channelsService = { findByUserId: jest.fn().mockResolvedValue(CHANNEL) };
    videoState = {
      createDraft: jest.fn<Promise<Video>, [CreateDraftInput]>((input) =>
        Promise.resolve(videoFrom(input)),
      ),
      findOwnedBySlug: jest
        .fn<Promise<Video | null>, [string, string]>()
        .mockResolvedValue(null),
      findById: jest.fn<Promise<Video | null>, [string]>(),
    };
    storage = {
      createMultipartUpload: jest
        .fn<Promise<string>, [string, string]>()
        .mockResolvedValue('upload-1'),
      listParts: jest.fn<Promise<UploadedPart[]>, [string, string]>(),
      headObject: jest.fn<Promise<ObjectHead>, [string]>(),
      probeUpload: jest
        .fn<Promise<void>, [string, string]>()
        .mockResolvedValue(undefined),
    };
    presigner = {
      presignUploadParts: jest.fn<
        Promise<PresignedUploadParts>,
        [string, string, number[]]
      >((_key, _uploadId, partNumbers) =>
        Promise.resolve({
          parts: partNumbers.map((partNumber) => ({
            partNumber,
            url: `http://storage/part-${partNumber}`,
          })),
          expiresAt: new Date('2026-12-02T12:00:00Z'),
        }),
      ),
    };

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: ChannelsService, useValue: channelsService },
        { provide: VideoStateService, useValue: videoState },
        { provide: StorageService, useValue: storage },
        { provide: StoragePresignerService, useValue: presigner },
      ],
    }).compile();

    service = module.get(VideosService);
  });

  describe('initiate', () => {
    it('should open the multipart on videos/{id}/original before inserting the draft with the same id', async () => {
      const result = await service.initiate(USER_ID, createDto());

      const [key, contentType] = storage.createMultipartUpload.mock.calls[0];
      const input = videoState.createDraft.mock.calls[0][0];
      expect(contentType).toBe('video/mp4');
      expect(key).toBe(`videos/${input.id}/original`);
      expect(input).toMatchObject({
        channelId: CHANNEL.id,
        uploadId: 'upload-1',
        declaredSizeBytes: 134217729,
        originalKey: key,
      });
      expect(result.video.id).toBe(input.id);
      expect(result).not.toHaveProperty('video.uploadId');
    });

    it('should retry a slug collision with a new slug and the same id', async () => {
      videoState.createDraft.mockImplementationOnce((input: CreateDraftInput) =>
        Promise.reject(new VideoSlugConflictError(input.slug)),
      );

      await service.initiate(USER_ID, createDto());

      const [first, second] = videoState.createDraft.mock.calls.map(
        (call) => call[0],
      );
      expect(videoState.createDraft).toHaveBeenCalledTimes(2);
      expect(second.id).toBe(first.id);
      expect(second.originalKey).toBe(first.originalKey);
      expect(second.slug).not.toBe(first.slug);
    });

    it('should give up after repeated slug collisions', async () => {
      videoState.createDraft.mockImplementation((input: CreateDraftInput) =>
        Promise.reject(new VideoSlugConflictError(input.slug)),
      );

      await expect(
        service.initiate(USER_ID, createDto()),
      ).rejects.toBeInstanceOf(VideoSlugConflictError);
      expect(videoState.createDraft).toHaveBeenCalledTimes(5);
    });

    it('should throw StorageUnavailableException and not insert when storage is unavailable', async () => {
      storage.createMultipartUpload.mockRejectedValue(
        new StorageUnavailableError(new Error('getaddrinfo ENOTFOUND')),
      );

      await expect(
        service.initiate(USER_ID, createDto()),
      ).rejects.toBeInstanceOf(StorageUnavailableException);
      expect(videoState.createDraft).not.toHaveBeenCalled();
    });

    it.each([
      [1, 1],
      [67108864, 1],
      [67108865, 2],
      [134217729, 3],
      [10737418240, 160],
    ])(
      'should compute totalParts for sizeBytes %d as %d with 64 MiB parts',
      async (sizeBytes, totalParts) => {
        const result = await service.initiate(
          USER_ID,
          createDto({ sizeBytes }),
        );

        expect(result.upload).toEqual({ partSizeBytes: 67108864, totalParts });
      },
    );
  });

  describe('getOwned', () => {
    const OWNED = { id: 'video-1', slug: 'abcdefghijk' } as Video;

    it('should look the slug up within the caller channel', async () => {
      videoState.findOwnedBySlug.mockResolvedValue(OWNED);

      await expect(service.getOwned(USER_ID, OWNED.slug)).resolves.toBe(OWNED);
      expect(videoState.findOwnedBySlug).toHaveBeenCalledWith(
        CHANNEL.id,
        OWNED.slug,
      );
    });

    it('should throw VideoNotFoundException for a missing video', async () => {
      await expect(
        service.getOwned(USER_ID, 'missingSlug'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('should throw VideoNotFoundException for a video of another channel', async () => {
      // The lookup is scoped by the caller's channel, so another channel's
      // video is not found — same outcome as a missing slug.
      videoState.findOwnedBySlug.mockImplementation((channelId, slug) =>
        Promise.resolve(
          channelId === 'other-channel' && slug === OWNED.slug ? OWNED : null,
        ),
      );

      await expect(
        service.getOwned(USER_ID, OWNED.slug),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('should throw VideoNotFoundException when the caller has no channel', async () => {
      channelsService.findByUserId.mockResolvedValue(null);

      await expect(
        service.getOwned(USER_ID, OWNED.slug),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      expect(videoState.findOwnedBySlug).not.toHaveBeenCalled();
    });
  });

  describe('upload session', () => {
    const NETWORK_ERROR = new StorageUnavailableError(
      new Error('getaddrinfo ENOTFOUND'),
    );

    function storedVideo(
      status: VideoProcessingStatus = VideoProcessingStatus.DRAFT,
    ): Video {
      return {
        id: 'video-1',
        slug: 'abcdefghijk',
        processing_status: status,
        upload_id: 'upload-1',
        original_key: 'videos/video-1/original',
        declared_size_bytes: 134217729,
      } as Video;
    }

    describe('resolveMissingUpload (rule IC-6)', () => {
      it('should throw VideoNotInUploadException when the re-read video left draft', async () => {
        videoState.findById.mockResolvedValue(
          storedVideo(VideoProcessingStatus.PROCESSING),
        );

        await expect(
          service.resolveMissingUpload(storedVideo()),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
        expect(storage.headObject).not.toHaveBeenCalled();
      });

      it('should throw UploadExpiredException when the video is draft and the original is absent', async () => {
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockRejectedValue(new StorageObjectNotFoundError());

        await expect(
          service.resolveMissingUpload(storedVideo()),
        ).rejects.toBeInstanceOf(UploadExpiredException);
        expect(storage.headObject).toHaveBeenCalledWith(
          'videos/video-1/original',
        );
      });

      it('should return the object head when the video is draft and the original is present', async () => {
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockResolvedValue({ sizeBytes: 1000 });

        await expect(
          service.resolveMissingUpload(storedVideo()),
        ).resolves.toEqual({ sizeBytes: 1000 });
      });

      it('should throw StorageUnavailableException when HeadObject fails', async () => {
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockRejectedValue(NETWORK_ERROR);

        await expect(
          service.resolveMissingUpload(storedVideo()),
        ).rejects.toBeInstanceOf(StorageUnavailableException);
      });
    });

    describe('listUploadedParts', () => {
      const PARTS: UploadedPart[] = [
        { partNumber: 1, etag: '"a"', sizeBytes: 67108864 },
        { partNumber: 2, etag: '"b"', sizeBytes: 67108864 },
      ];

      it('should list the parts of the draft upload', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.listParts.mockResolvedValue(PARTS);

        await expect(
          service.listUploadedParts(USER_ID, 'abcdefghijk'),
        ).resolves.toEqual(PARTS);
        expect(storage.listParts).toHaveBeenCalledWith(
          'videos/video-1/original',
          'upload-1',
        );
      });

      it.each([
        VideoProcessingStatus.PROCESSING,
        VideoProcessingStatus.READY,
        VideoProcessingStatus.FAILED,
      ])(
        'should throw VideoNotInUploadException for a %s video without calling storage',
        async (status) => {
          videoState.findOwnedBySlug.mockResolvedValue(storedVideo(status));

          await expect(
            service.listUploadedParts(USER_ID, 'abcdefghijk'),
          ).rejects.toBeInstanceOf(VideoNotInUploadException);
          expect(storage.listParts).not.toHaveBeenCalled();
        },
      );

      it('should throw VideoNotInUploadException when NoSuchUpload resolves to a consumed upload', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.listParts.mockRejectedValue(new MultipartUploadNotFoundError());
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockResolvedValue({ sizeBytes: 1000 });

        await expect(
          service.listUploadedParts(USER_ID, 'abcdefghijk'),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
      });

      it('should throw UploadExpiredException when NoSuchUpload resolves to an absent original', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.listParts.mockRejectedValue(new MultipartUploadNotFoundError());
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockRejectedValue(new StorageObjectNotFoundError());

        await expect(
          service.listUploadedParts(USER_ID, 'abcdefghijk'),
        ).rejects.toBeInstanceOf(UploadExpiredException);
      });

      it('should throw StorageUnavailableException when ListParts fails on the network', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.listParts.mockRejectedValue(NETWORK_ERROR);

        await expect(
          service.listUploadedParts(USER_ID, 'abcdefghijk'),
        ).rejects.toBeInstanceOf(StorageUnavailableException);
        expect(videoState.findById).not.toHaveBeenCalled();
      });
    });

    describe('getPartUrls', () => {
      // declared_size_bytes 134217729 → totalParts 3
      it('should probe the upload and sign the requested parts with the public presigner', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());

        const result = await service.getPartUrls(
          USER_ID,
          'abcdefghijk',
          [1, 3],
        );

        expect(storage.probeUpload).toHaveBeenCalledWith(
          'videos/video-1/original',
          'upload-1',
        );
        expect(presigner.presignUploadParts).toHaveBeenCalledWith(
          'videos/video-1/original',
          'upload-1',
          [1, 3],
        );
        expect(result.parts.map((p) => p.partNumber)).toEqual([1, 3]);
      });

      it('should reject a part number above totalParts with BadRequestException before touching storage', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());

        await expect(
          service.getPartUrls(USER_ID, 'abcdefghijk', [3, 4]),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(storage.probeUpload).not.toHaveBeenCalled();
        expect(presigner.presignUploadParts).not.toHaveBeenCalled();
      });

      it('should check the draft state before the totalParts limit', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(
          storedVideo(VideoProcessingStatus.READY),
        );

        await expect(
          service.getPartUrls(USER_ID, 'abcdefghijk', [99]),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
      });

      it('should check ownership first', async () => {
        await expect(
          service.getPartUrls(USER_ID, 'abcdefghijk', [99]),
        ).rejects.toBeInstanceOf(VideoNotFoundException);
      });

      it('should delegate NoSuchUpload to rule IC-6 and sign nothing when the original is absent', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.probeUpload.mockRejectedValue(
          new MultipartUploadNotFoundError(),
        );
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockRejectedValue(new StorageObjectNotFoundError());

        await expect(
          service.getPartUrls(USER_ID, 'abcdefghijk', [1]),
        ).rejects.toBeInstanceOf(UploadExpiredException);
        expect(presigner.presignUploadParts).not.toHaveBeenCalled();
      });

      it('should answer VideoNotInUploadException when NoSuchUpload resolves to a consumed upload', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.probeUpload.mockRejectedValue(
          new MultipartUploadNotFoundError(),
        );
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockResolvedValue({ sizeBytes: 1000 });

        await expect(
          service.getPartUrls(USER_ID, 'abcdefghijk', [1]),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
        expect(presigner.presignUploadParts).not.toHaveBeenCalled();
      });

      it('should throw StorageUnavailableException when the probe fails on the network', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.probeUpload.mockRejectedValue(NETWORK_ERROR);

        await expect(
          service.getPartUrls(USER_ID, 'abcdefghijk', [1]),
        ).rejects.toBeInstanceOf(StorageUnavailableException);
        expect(presigner.presignUploadParts).not.toHaveBeenCalled();
      });
    });
  });
});
