import { Test } from '@nestjs/testing';
import { UnrecoverableError, type Job } from 'bullmq';
import type { VideoProcessingJobData } from '../queue/video-processing.constants';
import { StoragePresignerService } from '../storage/storage-presigner.service';
import {
  StorageObjectNotFoundError,
  StorageUnavailableError,
} from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import {
  type Video,
  VideoProcessingStatus,
} from '../videos/entities/video.entity';
import { VideoStateService } from '../videos/video-state.service';
import { buildPlayback, extractThumbnail } from './media/ffmpeg';
import { FfprobeFailedError, probe, type FfprobeResult } from './media/ffprobe';
import { ScratchDirService } from './scratch-dir.service';
import { isLastAttempt, VideoProcessor } from './video.processor';

jest.mock('./media/ffprobe', () => ({
  ...jest.requireActual<typeof import('./media/ffprobe')>('./media/ffprobe'),
  probe: jest.fn(),
}));
jest.mock('./media/ffmpeg', () => ({
  buildPlayback: jest.fn(),
  extractThumbnail: jest.fn(),
}));

const VIDEO_ID = '7f1c2a8e-1111-4222-8333-944455556666';
const SCRATCH = `/scratch/${VIDEO_ID}-2`;

const ACCEPTED_PROBE: FfprobeResult = {
  format: {
    format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: '2.0',
    bit_rate: '500',
  },
  streams: [
    {
      index: 0,
      codec_type: 'video',
      codec_name: 'h264',
      width: 320,
      height: 180,
      disposition: { attached_pic: 0 },
    },
    { index: 1, codec_type: 'audio', codec_name: 'aac' },
  ],
};

function videoRow(overrides: Partial<Video> = {}): Video {
  return {
    id: VIDEO_ID,
    processing_status: VideoProcessingStatus.PROCESSING,
    processing_attempt: 2,
    original_key: `videos/${VIDEO_ID}/original`,
    ...overrides,
  } as Video;
}

function jobOf(
  data: Partial<VideoProcessingJobData> = {},
  attemptsMade = 0,
): Job<VideoProcessingJobData> {
  return {
    id: `${VIDEO_ID}-2`,
    data: { videoId: VIDEO_ID, attempt: 2, ...data },
    attemptsMade,
    opts: { attempts: 3 },
  } as Job<VideoProcessingJobData>;
}

describe('VideoProcessor', () => {
  let processor: VideoProcessor;
  const videoState = {
    findById: jest.fn(),
    markReady: jest.fn(),
    markFailed: jest.fn(),
  };
  const storage = {
    headObject: jest.fn(),
    deleteObject: jest.fn(),
    uploadFile: jest.fn(),
  };
  const presigner = { presignInternalRead: jest.fn() };
  const scratch = { create: jest.fn(), remove: jest.fn() };
  const probeMock = jest.mocked(probe);

  beforeEach(async () => {
    jest.resetAllMocks();
    videoState.findById.mockResolvedValue(videoRow());
    videoState.markReady.mockResolvedValue(true);
    videoState.markFailed.mockResolvedValue(true);
    storage.headObject.mockResolvedValue({ contentLength: 10 });
    presigner.presignInternalRead.mockResolvedValue({
      url: 'http://minio:9000/signed',
      expiresAt: new Date(),
    });
    scratch.create.mockResolvedValue(SCRATCH);
    probeMock.mockResolvedValue(ACCEPTED_PROBE);

    const module = await Test.createTestingModule({
      providers: [
        VideoProcessor,
        { provide: VideoStateService, useValue: videoState },
        { provide: StorageService, useValue: storage },
        { provide: StoragePresignerService, useValue: presigner },
        { provide: ScratchDirService, useValue: scratch },
      ],
    }).compile();
    processor = module.get(VideoProcessor);
  });

  describe('start guard', () => {
    it.each([
      ['a video that no longer exists', null],
      [
        'a video in ready',
        videoRow({ processing_status: VideoProcessingStatus.READY }),
      ],
      [
        'a video in failed',
        videoRow({ processing_status: VideoProcessingStatus.FAILED }),
      ],
      ['an older attempt (video at 3)', videoRow({ processing_attempt: 3 })],
    ])(
      'should end successfully without side effects for %s',
      async (_, row) => {
        videoState.findById.mockResolvedValue(row);

        await expect(processor.process(jobOf())).resolves.toBe(
          'skipped-stale-job',
        );

        expect(scratch.create).not.toHaveBeenCalled();
        expect(storage.headObject).not.toHaveBeenCalled();
        expect(videoState.markReady).not.toHaveBeenCalled();
        expect(videoState.markFailed).not.toHaveBeenCalled();
      },
    );
  });

  it('should produce the outputs, upload them and mark ready for the job attempt', async () => {
    await expect(processor.process(jobOf())).resolves.toBe('ready');

    expect(scratch.create).toHaveBeenCalledWith(VIDEO_ID, 2);
    expect(jest.mocked(extractThumbnail)).toHaveBeenCalledWith(
      'http://minio:9000/signed',
      expect.objectContaining({ idxVideo: 0, idxAudio: 1 }),
      `${SCRATCH}/thumbnail.jpg`,
    );
    expect(storage.uploadFile).toHaveBeenCalledWith(
      `videos/${VIDEO_ID}/playback.mp4`,
      `${SCRATCH}/playback.mp4`,
      'video/mp4',
    );
    expect(storage.uploadFile).toHaveBeenCalledWith(
      `videos/${VIDEO_ID}/thumbnail.jpg`,
      `${SCRATCH}/thumbnail.jpg`,
      'image/jpeg',
    );
    expect(videoState.markReady).toHaveBeenCalledWith(
      VIDEO_ID,
      2,
      expect.objectContaining({ videoCodec: 'h264', width: 320 }),
      {
        playbackKey: `videos/${VIDEO_ID}/playback.mp4`,
        thumbnailKey: `videos/${VIDEO_ID}/thumbnail.jpg`,
      },
    );
    expect(scratch.remove).toHaveBeenCalledWith(SCRATCH);
  });

  it('should upload both outputs before the ready update', async () => {
    const order: string[] = [];
    storage.uploadFile.mockImplementation((key: string) => {
      order.push(key);
      return Promise.resolve();
    });
    videoState.markReady.mockImplementation(() => {
      order.push('markReady');
      return Promise.resolve(true);
    });

    await processor.process(jobOf());

    expect(order[order.length - 1]).toBe('markReady');
    expect(order).toHaveLength(3);
  });

  it('should discard the result without error when the ready update affects 0 rows', async () => {
    videoState.markReady.mockResolvedValue(false);

    await expect(processor.process(jobOf())).resolves.toBe(
      'discarded-final-update',
    );
    expect(videoState.markFailed).not.toHaveBeenCalled();
  });

  describe('permanent rejection', () => {
    it('should mark NO_VIDEO_STREAM, delete the original and end without retry', async () => {
      probeMock.mockResolvedValue({
        ...ACCEPTED_PROBE,
        streams: [{ index: 0, codec_type: 'audio', codec_name: 'aac' }],
      });

      await expect(processor.process(jobOf())).rejects.toBeInstanceOf(
        UnrecoverableError,
      );

      expect(videoState.markFailed).toHaveBeenCalledWith(
        VIDEO_ID,
        2,
        'NO_VIDEO_STREAM',
      );
      expect(storage.deleteObject).toHaveBeenCalledWith(
        `videos/${VIDEO_ID}/original`,
      );
      expect(jest.mocked(buildPlayback)).not.toHaveBeenCalled();
      expect(scratch.remove).toHaveBeenCalledWith(SCRATCH);
    });

    it('should keep the UnrecoverableError when the best-effort delete fails', async () => {
      probeMock.mockResolvedValue({
        ...ACCEPTED_PROBE,
        format: { format_name: 'avi' },
      });
      storage.deleteObject.mockRejectedValue(new StorageUnavailableError());

      await expect(processor.process(jobOf())).rejects.toThrow(
        new UnrecoverableError('UNSUPPORTED_FORMAT'),
      );
    });

    it('should not delete nor fail when the failed update affects 0 rows', async () => {
      probeMock.mockResolvedValue({
        ...ACCEPTED_PROBE,
        format: { format_name: 'avi' },
      });
      videoState.markFailed.mockResolvedValue(false);

      await expect(processor.process(jobOf())).resolves.toBe(
        'discarded-final-update',
      );
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });
  });

  describe('probe failure classification', () => {
    beforeEach(() => {
      probeMock.mockRejectedValue(new FfprobeFailedError('ffprobe exited'));
    });

    it('should reject with UNSUPPORTED_FORMAT when the original is still readable', async () => {
      await expect(processor.process(jobOf())).rejects.toBeInstanceOf(
        UnrecoverableError,
      );

      expect(storage.headObject).toHaveBeenCalledTimes(2);
      expect(videoState.markFailed).toHaveBeenCalledWith(
        VIDEO_ID,
        2,
        'UNSUPPORTED_FORMAT',
      );
    });

    it('should be a transient failure when the second HeadObject fails', async () => {
      const storageDown = new StorageUnavailableError();
      storage.headObject
        .mockResolvedValueOnce({ contentLength: 10 })
        .mockRejectedValueOnce(storageDown);

      await expect(processor.process(jobOf())).rejects.toBe(storageDown);

      expect(videoState.markFailed).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });
  });

  describe('transient failure', () => {
    it.each([0, 1])(
      'should rethrow without marking the video on run %p of 3',
      async (attemptsMade) => {
        const missing = new StorageObjectNotFoundError();
        storage.headObject.mockRejectedValue(missing);

        await expect(processor.process(jobOf({}, attemptsMade))).rejects.toBe(
          missing,
        );
        expect(videoState.markFailed).not.toHaveBeenCalled();
        expect(scratch.remove).toHaveBeenCalledWith(SCRATCH);
      },
    );

    it('should mark PROCESSING_ERROR before rethrowing on the last run', async () => {
      const ffmpegDown = new Error('ffmpeg exited 1');
      jest.mocked(buildPlayback).mockRejectedValue(ffmpegDown);

      await expect(processor.process(jobOf({}, 2))).rejects.toBe(ffmpegDown);

      expect(videoState.markFailed).toHaveBeenCalledWith(
        VIDEO_ID,
        2,
        'PROCESSING_ERROR',
      );
      expect(storage.deleteObject).not.toHaveBeenCalled();
      expect(scratch.remove).toHaveBeenCalledWith(SCRATCH);
    });
  });

  describe('isLastAttempt', () => {
    it.each([
      [0, 3, false],
      [1, 3, false],
      [2, 3, true],
      [0, undefined, true],
    ])('attemptsMade %p of %p → %p', (attemptsMade, attempts, expected) => {
      expect(isLastAttempt({ attemptsMade, opts: { attempts } } as Job)).toBe(
        expected,
      );
    });
  });
});
