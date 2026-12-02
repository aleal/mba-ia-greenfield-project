import {
  canRemux,
  type MediaSelection,
  playbackArgs,
  thumbnailArgs,
  thumbnailPositionSeconds,
} from './ffmpeg-args';

const URL = 'http://minio:9000/bucket/videos/id/original?X-Amz-Signature=x';
const OUT = '/scratch/id-1/out';

function selection(
  overrides: Partial<MediaSelection['metadata']> = {},
  idx: { idxVideo?: number; idxAudio?: number | null } = {},
): MediaSelection {
  return {
    idxVideo: idx.idxVideo ?? 0,
    idxAudio: idx.idxAudio === undefined ? 1 : idx.idxAudio,
    metadata: {
      durationSeconds: 20,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      audioCodec: 'aac',
      containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
      bitRate: 1000,
      ...overrides,
    },
  };
}

/** Value that follows `flag` in the argument list. */
function valueOf(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

function allValuesOf(args: string[], flag: string): string[] {
  return args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
}

describe('ffmpeg-args', () => {
  describe('thumbnailPositionSeconds', () => {
    it.each([
      [20, 2],
      [1, 0.1],
      [7.5, 0.75],
      [0.999, 0],
      [0.04, 0],
    ])('should seek duration %p to %p s', (duration, expected) => {
      expect(thumbnailPositionSeconds(duration)).toBe(expected);
    });
  });

  describe('thumbnailArgs', () => {
    it('should seek before the input, map the chosen video index and output one frame', () => {
      const args = thumbnailArgs(URL, selection({}, { idxVideo: 3 }), OUT);

      expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
      expect(valueOf(args, '-ss')).toBe('2');
      expect(valueOf(args, '-i')).toBe(URL);
      expect(allValuesOf(args, '-map')).toEqual(['0:3']);
      expect(valueOf(args, '-frames:v')).toBe('1');
      expect(args[args.length - 1]).toBe(OUT);
    });

    it('should seek to the first frame when the duration is below 1 s', () => {
      const args = thumbnailArgs(URL, selection({ durationSeconds: 0.5 }), OUT);

      expect(valueOf(args, '-ss')).toBe('0');
    });

    it('should cap the width at 1280 px without upscaling and keep the aspect ratio', () => {
      const args = thumbnailArgs(URL, selection(), OUT);

      expect(valueOf(args, '-vf')).toBe("scale='min(1280,iw)':-2");
    });
  });

  describe('canRemux', () => {
    it.each([
      ['h264', 'aac', 1, true],
      ['h264', null, null, true],
      ['h264', 'opus', 1, false],
      ['vp9', 'aac', 1, false],
      ['hevc', null, null, false],
    ])(
      'video %p + audio %p should remux = %p',
      (videoCodec, audioCodec, idxAudio, expected) => {
        expect(
          canRemux(
            selection({ videoCodec: videoCodec, audioCodec }, { idxAudio }),
          ),
        ).toBe(expected);
      },
    );
  });

  describe('playbackArgs', () => {
    it('should remux H.264/AAC with stream copy and faststart', () => {
      const args = playbackArgs(URL, selection(), OUT);

      expect(valueOf(args, '-c')).toBe('copy');
      expect(args).not.toContain('libx264');
      expect(valueOf(args, '-movflags')).toBe('+faststart');
      expect(valueOf(args, '-f')).toBe('mp4');
      expect(args[args.length - 1]).toBe(OUT);
    });

    it('should transcode to libx264 veryfast crf 23 and AAC 128k otherwise', () => {
      const args = playbackArgs(
        URL,
        selection({ videoCodec: 'vp9', audioCodec: 'opus' }),
        OUT,
      );

      expect(args).not.toContain('copy');
      expect(valueOf(args, '-c:v')).toBe('libx264');
      expect(valueOf(args, '-preset')).toBe('veryfast');
      expect(valueOf(args, '-crf')).toBe('23');
      expect(valueOf(args, '-c:a')).toBe('aac');
      expect(valueOf(args, '-b:a')).toBe('128k');
      expect(valueOf(args, '-movflags')).toBe('+faststart');
    });

    it('should map exactly the chosen video and audio indexes', () => {
      const args = playbackArgs(
        URL,
        selection({}, { idxVideo: 1, idxAudio: 2 }),
        OUT,
      );

      expect(allValuesOf(args, '-map')).toEqual(['0:1', '0:2']);
    });

    it('should map only the video and set no audio codec when there is no audio', () => {
      const args = playbackArgs(
        URL,
        selection({ videoCodec: 'vp9', audioCodec: null }, { idxAudio: null }),
        OUT,
      );

      expect(allValuesOf(args, '-map')).toEqual(['0:0']);
      expect(args).not.toContain('-c:a');
      expect(valueOf(args, '-c:v')).toBe('libx264');
    });
  });
});
