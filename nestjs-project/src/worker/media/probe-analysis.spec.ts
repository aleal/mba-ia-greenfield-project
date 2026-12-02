import type { FfprobeResult, FfprobeStream } from './ffprobe';
import { analyzeProbe } from './probe-analysis';

const MP4 = 'mov,mp4,m4a,3gp,3g2,mj2';

function videoStream(
  index: number,
  overrides: Partial<FfprobeStream> = {},
): FfprobeStream {
  return {
    index,
    codec_type: 'video',
    codec_name: 'h264',
    width: 1920,
    height: 1080,
    disposition: { attached_pic: 0 },
    ...overrides,
  };
}

function audioStream(index: number, codec = 'aac'): FfprobeStream {
  return { index, codec_type: 'audio', codec_name: codec };
}

function probeOf(
  streams: FfprobeStream[],
  format: FfprobeResult['format'] = {},
): FfprobeResult {
  return {
    format: {
      format_name: MP4,
      duration: '12.345000',
      bit_rate: '1234567',
      ...format,
    },
    streams,
  };
}

describe('analyzeProbe', () => {
  it('should accept a video with audio and build the metadata from the chosen streams', () => {
    const result = analyzeProbe(probeOf([videoStream(0), audioStream(1)]));

    expect(result).toEqual({
      accepted: true,
      idxVideo: 0,
      idxAudio: 1,
      metadata: {
        durationSeconds: 12.345,
        width: 1920,
        height: 1080,
        videoCodec: 'h264',
        audioCodec: 'aac',
        containerFormat: MP4,
        bitRate: 1234567,
      },
    });
  });

  it('should skip a cover art at index 0 and take the real video track at index 1', () => {
    const cover = videoStream(0, {
      codec_name: 'mjpeg',
      width: 600,
      height: 600,
      disposition: { attached_pic: 1 },
    });
    const real = videoStream(1, {
      codec_name: 'hevc',
      width: 1280,
      height: 720,
    });

    const result = analyzeProbe(probeOf([cover, real, audioStream(2)]));

    expect(result).toMatchObject({
      accepted: true,
      idxVideo: 1,
      idxAudio: 2,
      metadata: { videoCodec: 'hevc', width: 1280, height: 720 },
    });
  });

  it('should reject a file whose only video stream is a cover art with NO_VIDEO_STREAM', () => {
    const cover = videoStream(1, { disposition: { attached_pic: 1 } });

    expect(analyzeProbe(probeOf([audioStream(0), cover]))).toEqual({
      accepted: false,
      code: 'NO_VIDEO_STREAM',
    });
  });

  it('should reject an audio-only file with NO_VIDEO_STREAM', () => {
    expect(analyzeProbe(probeOf([audioStream(0)]))).toEqual({
      accepted: false,
      code: 'NO_VIDEO_STREAM',
    });
  });

  it('should accept a video without audio with idxAudio and audioCodec null', () => {
    const result = analyzeProbe(probeOf([videoStream(0)]));

    expect(result).toMatchObject({
      accepted: true,
      idxAudio: null,
      metadata: { audioCodec: null },
    });
  });

  it.each(['0.000000', '-1', undefined, 'N/A'])(
    'should reject a duration of %p with NO_VIDEO_STREAM',
    (duration) => {
      const probe = probeOf([videoStream(0)]);
      probe.format = { ...probe.format, duration };

      expect(analyzeProbe(probe)).toEqual({
        accepted: false,
        code: 'NO_VIDEO_STREAM',
      });
    },
  );

  it.each(['image2', 'avi', 'mpegts', 'mov', undefined])(
    'should reject format_name %p with UNSUPPORTED_FORMAT',
    (formatName) => {
      const probe = probeOf([videoStream(0), audioStream(1)]);
      probe.format = { ...probe.format, format_name: formatName };

      expect(analyzeProbe(probe)).toEqual({
        accepted: false,
        code: 'UNSUPPORTED_FORMAT',
      });
    },
  );

  it('should check the format before the streams', () => {
    const probe = probeOf([audioStream(0)], { format_name: 'mp3' });

    expect(analyzeProbe(probe)).toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
  });

  it('should keep the format_name literal for matroska,webm', () => {
    const result = analyzeProbe(
      probeOf([videoStream(0, { codec_name: 'vp9' }), audioStream(1, 'opus')], {
        format_name: 'matroska,webm',
      }),
    );

    expect(result).toMatchObject({
      accepted: true,
      metadata: { containerFormat: 'matroska,webm', audioCodec: 'opus' },
    });
  });

  it('should set bitRate to null when ffprobe does not report it', () => {
    const result = analyzeProbe(
      probeOf([videoStream(0)], { bit_rate: undefined }),
    );

    expect(result).toMatchObject({ metadata: { bitRate: null } });
  });
});
