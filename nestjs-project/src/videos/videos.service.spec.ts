import { Test } from '@nestjs/testing';
import { ChannelsService } from '../channels/channels.service';
import { EnqueueFailedError } from '../queue/queue.errors';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import type { Channel } from '../channels/entities/channel.entity';
import {
  InvalidMultipartPartsError,
  MultipartUploadNotFoundError,
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from '../storage/storage.errors';
import {
  type DeliveryOptions,
  type PresignedUploadParts,
  type PresignedUrl,
  StoragePresignerService,
} from '../storage/storage-presigner.service';
import {
  type CompletedPart,
  type ObjectHead,
  StorageService,
  type UploadedPart,
} from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { type Video, VideoProcessingStatus } from './entities/video.entity';
import {
  InvalidContentException,
  InvalidSizeException,
  InvalidUploadPartsException,
  PartNumberOutOfRangeException,
  QueueUnavailableException,
  StorageUnavailableException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotInUploadException,
  VideoNotReadyException,
  VideoNotReprocessableException,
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
    startProcessingFromDraft: jest.Mock<
      Promise<number | null>,
      [string, number]
    >;
    rejectDraft: jest.Mock<Promise<boolean>, [string, string, number]>;
    compensateEnqueueFailure: jest.Mock<Promise<boolean>, [string]>;
    startReprocessing: jest.Mock<Promise<number | null>, [string]>;
  };
  let producer: { enqueue: jest.Mock<Promise<void>, [string, number]> };
  let storage: {
    createMultipartUpload: jest.Mock<Promise<string>, [string, string]>;
    listParts: jest.Mock<Promise<UploadedPart[]>, [string, string]>;
    headObject: jest.Mock<Promise<ObjectHead>, [string]>;
    probeUpload: jest.Mock<Promise<void>, [string, string]>;
    completeMultipartUpload: jest.Mock<
      Promise<void>,
      [string, string, CompletedPart[]]
    >;
    readRange: jest.Mock<Promise<Buffer>, [string, number, number]>;
    deleteObject: jest.Mock<Promise<void>, [string]>;
  };
  let presigner: {
    presignUploadParts: jest.Mock<
      Promise<PresignedUploadParts>,
      [string, string, number[]]
    >;
    presignDelivery: jest.Mock<
      Promise<PresignedUrl>,
      [string, DeliveryOptions?]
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
      startProcessingFromDraft: jest
        .fn<Promise<number | null>, [string, number]>()
        .mockResolvedValue(1),
      rejectDraft: jest
        .fn<Promise<boolean>, [string, string, number]>()
        .mockResolvedValue(true),
      compensateEnqueueFailure: jest
        .fn<Promise<boolean>, [string]>()
        .mockResolvedValue(true),
      startReprocessing: jest.fn<Promise<number | null>, [string]>(),
    };
    producer = {
      enqueue: jest
        .fn<Promise<void>, [string, number]>()
        .mockResolvedValue(undefined),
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
      completeMultipartUpload: jest
        .fn<Promise<void>, [string, string, CompletedPart[]]>()
        .mockResolvedValue(undefined),
      readRange: jest.fn<Promise<Buffer>, [string, number, number]>(),
      deleteObject: jest
        .fn<Promise<void>, [string]>()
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
      presignDelivery: jest.fn<
        Promise<PresignedUrl>,
        [string, DeliveryOptions?]
      >((key) =>
        Promise.resolve({
          url: `http://storage/${key}`,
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
        { provide: VideoProcessingProducer, useValue: producer },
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

      it('should reject a part number above totalParts with PartNumberOutOfRangeException before touching storage', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());

        await expect(
          service.getPartUrls(USER_ID, 'abcdefghijk', [3, 4]),
        ).rejects.toBeInstanceOf(PartNumberOutOfRangeException);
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

    describe('runCompleteStoragePhase', () => {
      const DECLARED = 134217729;
      const PARTS: CompletedPart[] = [{ partNumber: 1, etag: '"etag-1"' }];
      // 8-byte ISO-BMFF head: box size + 'ftyp'
      const MP4_HEAD = Buffer.concat([
        Buffer.from([0, 0, 0, 0x20]),
        Buffer.from('ftypisom', 'latin1'),
      ]);
      const PDF_HEAD = Buffer.from('%PDF-1.4\n%', 'latin1');

      function arrangeAssembled(sizeBytes: number, head: Buffer): void {
        storage.headObject.mockResolvedValue({ sizeBytes });
        storage.readRange.mockResolvedValue(head);
      }

      it('should assemble the object, then accept it with the real size', async () => {
        arrangeAssembled(DECLARED, MP4_HEAD);

        const verdict = await service.runCompleteStoragePhase(
          storedVideo(),
          PARTS,
        );

        expect(verdict).toEqual({ outcome: 'accepted', sizeBytes: DECLARED });
        expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
          'videos/video-1/original',
          'upload-1',
          PARTS,
        );
        expect(storage.readRange).toHaveBeenCalledWith(
          'videos/video-1/original',
          0,
          4095,
        );
      });

      it('should reject INVALID_SIZE when the real size differs from the declared size, without reading the signature', async () => {
        arrangeAssembled(DECLARED - 1, MP4_HEAD);

        const verdict = await service.runCompleteStoragePhase(
          storedVideo(),
          PARTS,
        );

        expect(verdict).toEqual({
          outcome: 'rejected',
          code: 'INVALID_SIZE',
          sizeBytes: DECLARED - 1,
        });
        expect(storage.readRange).not.toHaveBeenCalled();
      });

      it('should reject INVALID_SIZE above 10 GiB even when it matches the declared size', async () => {
        const tooBig = 10737418241;
        arrangeAssembled(tooBig, MP4_HEAD);

        const verdict = await service.runCompleteStoragePhase(
          { ...storedVideo(), declared_size_bytes: tooBig } as Video,
          PARTS,
        );

        expect(verdict).toMatchObject({
          outcome: 'rejected',
          code: 'INVALID_SIZE',
        });
      });

      it('should reject INVALID_CONTENT when the signature is outside the allowlist', async () => {
        arrangeAssembled(DECLARED, PDF_HEAD);

        const verdict = await service.runCompleteStoragePhase(
          storedVideo(),
          PARTS,
        );

        expect(verdict).toEqual({
          outcome: 'rejected',
          code: 'INVALID_CONTENT',
          sizeBytes: DECLARED,
        });
      });

      it('should map rejected parts to InvalidUploadPartsException without reading the object', async () => {
        storage.completeMultipartUpload.mockRejectedValue(
          new InvalidMultipartPartsError(),
        );

        await expect(
          service.runCompleteStoragePhase(storedVideo(), PARTS),
        ).rejects.toBeInstanceOf(InvalidUploadPartsException);
        expect(storage.headObject).not.toHaveBeenCalled();
      });

      it('should resume from the assembled original on NoSuchUpload, reusing its head', async () => {
        storage.completeMultipartUpload.mockRejectedValue(
          new MultipartUploadNotFoundError(),
        );
        videoState.findById.mockResolvedValue(storedVideo());
        arrangeAssembled(DECLARED, MP4_HEAD);

        const verdict = await service.runCompleteStoragePhase(
          storedVideo(),
          PARTS,
        );

        expect(verdict).toEqual({ outcome: 'accepted', sizeBytes: DECLARED });
        expect(storage.headObject).toHaveBeenCalledTimes(1);
      });

      it('should answer UploadExpiredException on NoSuchUpload with the original absent', async () => {
        storage.completeMultipartUpload.mockRejectedValue(
          new MultipartUploadNotFoundError(),
        );
        videoState.findById.mockResolvedValue(storedVideo());
        storage.headObject.mockRejectedValue(new StorageObjectNotFoundError());

        await expect(
          service.runCompleteStoragePhase(storedVideo(), PARTS),
        ).rejects.toBeInstanceOf(UploadExpiredException);
      });

      it('should answer VideoNotInUploadException on NoSuchUpload when the video left draft', async () => {
        storage.completeMultipartUpload.mockRejectedValue(
          new MultipartUploadNotFoundError(),
        );
        videoState.findById.mockResolvedValue(
          storedVideo(VideoProcessingStatus.PROCESSING),
        );

        await expect(
          service.runCompleteStoragePhase(storedVideo(), PARTS),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
      });

      it.each([
        ['HeadObject', 'headObject'],
        ['the signature read', 'readRange'],
      ] as const)(
        'should answer VideoNotInUploadException when the original vanished at %s and the video left draft',
        async (_step, method) => {
          arrangeAssembled(DECLARED, MP4_HEAD);
          storage[method].mockRejectedValue(new StorageObjectNotFoundError());
          videoState.findById.mockResolvedValue(
            storedVideo(VideoProcessingStatus.FAILED),
          );

          await expect(
            service.runCompleteStoragePhase(storedVideo(), PARTS),
          ).rejects.toBeInstanceOf(VideoNotInUploadException);
        },
      );

      it('should answer UploadExpiredException when the original vanished and the video is still draft', async () => {
        arrangeAssembled(DECLARED, MP4_HEAD);
        storage.readRange.mockRejectedValue(new StorageObjectNotFoundError());
        videoState.findById.mockResolvedValue(storedVideo());

        await expect(
          service.runCompleteStoragePhase(storedVideo(), PARTS),
        ).rejects.toBeInstanceOf(UploadExpiredException);
      });

      it.each([
        ['CompleteMultipartUpload', 'completeMultipartUpload'],
        ['HeadObject', 'headObject'],
        ['the signature read', 'readRange'],
      ] as const)(
        'should throw StorageUnavailableException when %s fails on the network',
        async (_step, method) => {
          arrangeAssembled(DECLARED, MP4_HEAD);
          storage[method].mockRejectedValue(NETWORK_ERROR);

          await expect(
            service.runCompleteStoragePhase(storedVideo(), PARTS),
          ).rejects.toBeInstanceOf(StorageUnavailableException);
          expect(videoState.findById).not.toHaveBeenCalled();
        },
      );
    });

    describe('complete', () => {
      const DECLARED = 134217729;
      const PARTS: CompletedPart[] = [{ partNumber: 1, etag: '"etag-1"' }];
      const MP4_HEAD = Buffer.concat([
        Buffer.from([0, 0, 0, 0x20]),
        Buffer.from('ftypisom', 'latin1'),
      ]);
      const PDF_HEAD = Buffer.from('%PDF-1.4\n%', 'latin1');

      beforeEach(() => {
        videoState.findOwnedBySlug.mockResolvedValue(storedVideo());
        storage.headObject.mockResolvedValue({ sizeBytes: DECLARED });
        storage.readRange.mockResolvedValue(MP4_HEAD);
      });

      it('should move the draft to processing, enqueue attempt n and answer the re-read video', async () => {
        videoState.startProcessingFromDraft.mockResolvedValue(1);
        videoState.findById.mockResolvedValue({
          ...storedVideo(VideoProcessingStatus.PROCESSING),
          processing_attempt: 1,
          size_bytes: DECLARED,
        } as Video);

        const result = await service.complete(USER_ID, 'abcdefghijk', PARTS);

        expect(videoState.startProcessingFromDraft).toHaveBeenCalledWith(
          'video-1',
          DECLARED,
        );
        expect(producer.enqueue).toHaveBeenCalledWith('video-1', 1);
        expect(result.processingStatus).toBe('processing');
      });

      it('should check the draft state before touching storage', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(
          storedVideo(VideoProcessingStatus.PROCESSING),
        );

        await expect(
          service.complete(USER_ID, 'abcdefghijk', PARTS),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
        expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      });

      it('should answer VideoNotInUploadException to the loser of the conditional update, without enqueueing', async () => {
        videoState.startProcessingFromDraft.mockResolvedValue(null);

        await expect(
          service.complete(USER_ID, 'abcdefghijk', PARTS),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
        expect(producer.enqueue).not.toHaveBeenCalled();
      });

      it('should compensate and throw QueueUnavailableException when the enqueue fails', async () => {
        videoState.startProcessingFromDraft.mockResolvedValue(1);
        producer.enqueue.mockRejectedValue(
          new EnqueueFailedError(new Error('Connection is closed.')),
        );

        await expect(
          service.complete(USER_ID, 'abcdefghijk', PARTS),
        ).rejects.toBeInstanceOf(QueueUnavailableException);
        expect(videoState.compensateEnqueueFailure).toHaveBeenCalledWith(
          'video-1',
        );
        expect(storage.deleteObject).not.toHaveBeenCalled();
      });

      it('should reject INVALID_CONTENT: update to failed before deleting the original, then 422', async () => {
        storage.readRange.mockResolvedValue(PDF_HEAD);
        const order: string[] = [];
        videoState.rejectDraft.mockImplementation(() => {
          order.push('update');
          return Promise.resolve(true);
        });
        storage.deleteObject.mockImplementation(() => {
          order.push('delete');
          return Promise.resolve();
        });

        await expect(
          service.complete(USER_ID, 'abcdefghijk', PARTS),
        ).rejects.toBeInstanceOf(InvalidContentException);
        expect(videoState.rejectDraft).toHaveBeenCalledWith(
          'video-1',
          'INVALID_CONTENT',
          DECLARED,
        );
        expect(order).toEqual(['update', 'delete']);
        expect(storage.deleteObject).toHaveBeenCalledWith(
          'videos/video-1/original',
        );
        expect(videoState.startProcessingFromDraft).not.toHaveBeenCalled();
        expect(producer.enqueue).not.toHaveBeenCalled();
      });

      it('should reject INVALID_SIZE with the real size', async () => {
        storage.headObject.mockResolvedValue({ sizeBytes: DECLARED + 5 });

        await expect(
          service.complete(USER_ID, 'abcdefghijk', PARTS),
        ).rejects.toBeInstanceOf(InvalidSizeException);
        expect(videoState.rejectDraft).toHaveBeenCalledWith(
          'video-1',
          'INVALID_SIZE',
          DECLARED + 5,
        );
      });

      it('should keep the 422 when the delete of the rejected original fails', async () => {
        storage.readRange.mockResolvedValue(PDF_HEAD);
        storage.deleteObject.mockRejectedValue(NETWORK_ERROR);

        await expect(
          service.complete(USER_ID, 'abcdefghijk', PARTS),
        ).rejects.toBeInstanceOf(InvalidContentException);
      });

      it('should answer VideoNotInUploadException when the rejection update loses, without deleting', async () => {
        storage.readRange.mockResolvedValue(PDF_HEAD);
        videoState.rejectDraft.mockResolvedValue(false);

        await expect(
          service.complete(USER_ID, 'abcdefghijk', PARTS),
        ).rejects.toBeInstanceOf(VideoNotInUploadException);
        expect(storage.deleteObject).not.toHaveBeenCalled();
      });
    });
  });

  describe('reprocess', () => {
    const failedVideo = {
      id: 'video-1',
      slug: 'abcdefghijk',
      processing_status: VideoProcessingStatus.FAILED,
      processing_error_code: 'PROCESSING_ERROR',
      processing_attempt: 1,
    } as Video;

    beforeEach(() => {
      videoState.findOwnedBySlug.mockResolvedValue(failedVideo);
    });

    it('should enqueue the incremented attempt and answer the re-read video', async () => {
      videoState.startReprocessing.mockResolvedValue(2);
      videoState.findById.mockResolvedValue({
        ...failedVideo,
        processing_status: VideoProcessingStatus.PROCESSING,
        processing_error_code: null,
        processing_attempt: 2,
      } as Video);

      const result = await service.reprocess(USER_ID, 'abcdefghijk');

      expect(producer.enqueue).toHaveBeenCalledWith('video-1', 2);
      expect(result.processingStatus).toBe('processing');
    });

    it('should throw VideoNotReprocessableException when the video is not eligible, without enqueueing', async () => {
      videoState.startReprocessing.mockResolvedValue(null);

      await expect(
        service.reprocess(USER_ID, 'abcdefghijk'),
      ).rejects.toBeInstanceOf(VideoNotReprocessableException);
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('should compensate and throw QueueUnavailableException when the enqueue fails', async () => {
      videoState.startReprocessing.mockResolvedValue(2);
      producer.enqueue.mockRejectedValue(
        new EnqueueFailedError(new Error('enqueue timed out')),
      );

      await expect(
        service.reprocess(USER_ID, 'abcdefghijk'),
      ).rejects.toBeInstanceOf(QueueUnavailableException);
      expect(videoState.compensateEnqueueFailure).toHaveBeenCalledWith(
        'video-1',
      );
    });

    it('should check ownership before any transition', async () => {
      videoState.findOwnedBySlug.mockResolvedValue(null);

      await expect(
        service.reprocess(USER_ID, 'abcdefghijk'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      expect(videoState.startReprocessing).not.toHaveBeenCalled();
    });
  });

  describe('delivery URLs', () => {
    function videoIn(status: VideoProcessingStatus): Video {
      return {
        id: 'video-1',
        slug: 'abcdefghijk',
        processing_status: status,
        playback_key: 'videos/video-1/playback.mp4',
      } as Video;
    }

    describe('getPlaybackUrl', () => {
      it('should sign the playback_key of a ready video as a plain delivery URL', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(
          videoIn(VideoProcessingStatus.READY),
        );

        const result = await service.getPlaybackUrl(USER_ID, 'abcdefghijk');

        expect(presigner.presignDelivery).toHaveBeenCalledWith(
          'videos/video-1/playback.mp4',
        );
        expect(result.url).toBe('http://storage/videos/video-1/playback.mp4');
      });

      it.each([
        VideoProcessingStatus.DRAFT,
        VideoProcessingStatus.PROCESSING,
        VideoProcessingStatus.FAILED,
      ])(
        'should throw VideoNotReadyException for a %s video without signing',
        async (status) => {
          videoState.findOwnedBySlug.mockResolvedValue(videoIn(status));

          await expect(
            service.getPlaybackUrl(USER_ID, 'abcdefghijk'),
          ).rejects.toBeInstanceOf(VideoNotReadyException);
          expect(presigner.presignDelivery).not.toHaveBeenCalled();
        },
      );

      it('should answer VideoNotFoundException for a video outside the caller channel', async () => {
        await expect(
          service.getPlaybackUrl(USER_ID, 'abcdefghijk'),
        ).rejects.toBeInstanceOf(VideoNotFoundException);
      });
    });

    describe('getDownloadUrl', () => {
      it('should sign the playback_key as an attachment named after the slug', async () => {
        videoState.findOwnedBySlug.mockResolvedValue(
          videoIn(VideoProcessingStatus.READY),
        );

        await service.getDownloadUrl(USER_ID, 'abcdefghijk');

        expect(presigner.presignDelivery).toHaveBeenCalledWith(
          'videos/video-1/playback.mp4',
          { downloadFilename: 'abcdefghijk.mp4' },
        );
      });

      it.each([
        VideoProcessingStatus.DRAFT,
        VideoProcessingStatus.PROCESSING,
        VideoProcessingStatus.FAILED,
      ])(
        'should throw VideoNotReadyException for a %s video without signing',
        async (status) => {
          videoState.findOwnedBySlug.mockResolvedValue(videoIn(status));

          await expect(
            service.getDownloadUrl(USER_ID, 'abcdefghijk'),
          ).rejects.toBeInstanceOf(VideoNotReadyException);
          expect(presigner.presignDelivery).not.toHaveBeenCalled();
        },
      );
    });
  });
});
