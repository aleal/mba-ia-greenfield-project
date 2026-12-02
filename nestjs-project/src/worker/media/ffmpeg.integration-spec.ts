import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { StoragePresignerService } from '../../storage/storage-presigner.service';
import {
  clearTestBucket,
  createStorageTestingModule,
  createTestS3Client,
  ensureTestBucket,
  TEST_BUCKET,
} from '../../test/storage';
import type { MediaSelection } from './ffmpeg-args';
import { buildPlayback, extractThumbnail, FfmpegFailedError } from './ffmpeg';
import { probe, type FfprobeResult, type FfprobeStream } from './ffprobe';
import { analyzeProbe } from './probe-analysis';

const execFileAsync = promisify(execFile);

/** Stream fields ffprobe prints that the worker does not read. */
type StreamWithRate = FfprobeStream & { bit_rate?: string; profile?: string };
const FIXTURES_DIR = join(__dirname, '../../../test/fixtures/video');

/** Top-level MP4 box types in file order. */
async function topLevelBoxes(path: string): Promise<string[]> {
  const buf = await readFile(path);
  const boxes: string[] = [];
  let offset = 0;
  while (offset + 8 <= buf.length) {
    let size = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    if (size === 1) size = Number(buf.readBigUInt64BE(offset + 8));
    if (size === 0) size = buf.length - offset;
    boxes.push(type);
    offset += size;
  }
  return boxes;
}

function expectMoovBeforeMdat(boxes: string[]): void {
  expect(boxes).toContain('moov');
  expect(boxes).toContain('mdat');
  expect(boxes.indexOf('moov')).toBeLessThan(boxes.indexOf('mdat'));
}

async function probeFile(path: string): Promise<FfprobeResult> {
  return probe(path);
}

function selectionOf(result: ReturnType<typeof analyzeProbe>): MediaSelection {
  if (!result.accepted) throw new Error(`rejected: ${result.code}`);
  return result;
}

describe('extractThumbnail / buildPlayback (integration)', () => {
  let s3: S3Client;
  let module: TestingModule;
  let presigner: StoragePresignerService;
  let scratch: string;

  beforeAll(async () => {
    s3 = createTestS3Client();
    await ensureTestBucket(s3);
    module = await createStorageTestingModule();
    presigner = module.get(StoragePresignerService);
  });

  afterAll(async () => {
    await clearTestBucket(s3);
    await module.close();
    s3.destroy();
  });

  beforeEach(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'ffmpeg-'));
  });

  afterEach(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  /** Stores `body` in the test bucket and returns its internal URL. */
  async function internalUrlFor(body: Buffer): Promise<string> {
    const key = `videos/${randomUUID()}/original`;
    await s3.send(
      new PutObjectCommand({ Bucket: TEST_BUCKET, Key: key, Body: body }),
    );
    return (await presigner.presignInternalRead(key)).url;
  }

  async function internalUrlOf(fixture: string): Promise<string> {
    return internalUrlFor(await readFile(join(FIXTURES_DIR, fixture)));
  }

  it('should remux h264-aac.mp4 (no faststart) into an H.264/AAC MP4 with moov before mdat', async () => {
    const input = join(FIXTURES_DIR, 'h264-aac.mp4');
    expect((await topLevelBoxes(input)).indexOf('moov')).toBeGreaterThan(
      (await topLevelBoxes(input)).indexOf('mdat'),
    );
    const url = await internalUrlOf('h264-aac.mp4');
    const selection = selectionOf(analyzeProbe(await probe(url)));
    const out = join(scratch, 'playback.mp4');

    await buildPlayback(url, selection, out);

    expectMoovBeforeMdat(await topLevelBoxes(out));
    const before = (await probeFile(input)).streams ?? [];
    const after = (await probeFile(out)).streams ?? [];
    expect(after.map((s) => s.codec_name)).toEqual(['h264', 'aac']);
    const videoBefore = before.find(
      (s) => s.codec_type === 'video',
    ) as StreamWithRate;
    const videoAfter = after.find(
      (s) => s.codec_type === 'video',
    ) as StreamWithRate;
    // Remux: the video bitstream is copied, not re-encoded.
    expect(videoAfter.bit_rate).toBe(videoBefore.bit_rate);
    expect(videoAfter.profile).toBe(videoBefore.profile);
  });

  it('should transcode vp9-opus.webm into an H.264/AAC faststart MP4 of 2 s', async () => {
    const url = await internalUrlOf('vp9-opus.webm');
    const selection = selectionOf(analyzeProbe(await probe(url)));
    const out = join(scratch, 'playback.mp4');

    await buildPlayback(url, selection, out);

    expectMoovBeforeMdat(await topLevelBoxes(out));
    const result = await probeFile(out);
    expect(result.streams?.map((s) => s.codec_name)).toEqual(['h264', 'aac']);
    expect(Number(result.format?.duration)).toBeCloseTo(2, 1);
  });

  it('should produce an MP4 without an audio stream for an input without audio', async () => {
    const url = await internalUrlOf('h264-aac.mp4');
    const analysis = selectionOf(analyzeProbe(await probe(url)));
    // Same input, but the analysis reports no audio stream.
    const selection: MediaSelection = {
      ...analysis,
      idxAudio: null,
      metadata: { ...analysis.metadata, audioCodec: null },
    };
    const out = join(scratch, 'playback.mp4');

    await buildPlayback(url, selection, out);

    const streams = (await probeFile(out)).streams ?? [];
    expect(streams.map((s) => s.codec_type)).toEqual(['video']);
  });

  it('should extract a decodable 320 px JPEG thumbnail from h264-aac.mp4 (no upscale)', async () => {
    const url = await internalUrlOf('h264-aac.mp4');
    const selection = selectionOf(analyzeProbe(await probe(url)));
    const out = join(scratch, 'thumbnail.jpg');

    await extractThumbnail(url, selection, out);

    const jpeg = await readFile(out);
    expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const [stream] = (await probeFile(out)).streams ?? [];
    expect(stream).toMatchObject({
      codec_name: 'mjpeg',
      width: 320,
      height: 180,
    });
  });

  it('should take the playback and the thumbnail from the real video stream when a cover sits at index 0', async () => {
    // MP4 input: a 64×64 still-image track at index 0, the real 320×180
    // H.264 track at index 1, audio at index 2.
    const input = join(scratch, 'cover-first.mp4');
    await execFileAsync('ffmpeg', [
      ...['-v', 'error', '-y', '-loop', '1', '-t', '2'],
      ...['-i', join(FIXTURES_DIR, 'image.jpg')],
      ...['-i', join(FIXTURES_DIR, 'h264-aac.mp4')],
      ...['-map', '0:v', '-map', '1:v', '-map', '1:a'],
      ...['-c:v:0', 'mjpeg', '-s:v:0', '64x64', '-c:v:1', 'copy'],
      ...['-c:a', 'copy', input],
    ]);
    const url = await internalUrlFor(await readFile(input));
    const analysis = selectionOf(analyzeProbe(await probe(url)));
    const selection: MediaSelection = { ...analysis, idxVideo: 1, idxAudio: 2 };
    const playback = join(scratch, 'playback.mp4');
    const thumbnail = join(scratch, 'thumbnail.jpg');

    await buildPlayback(url, selection, playback);
    await extractThumbnail(url, selection, thumbnail);

    const out = (await probeFile(playback)).streams ?? [];
    expect(out.map((s) => [s.codec_type, s.codec_name, s.width])).toEqual([
      ['video', 'h264', 320],
      ['audio', 'aac', undefined],
    ]);
    const [thumb] = (await probeFile(thumbnail)).streams ?? [];
    expect(thumb).toMatchObject({ width: 320, height: 180 });
  });

  it('should fail with FfmpegFailedError when ffmpeg exits 0 without writing the output', async () => {
    const url = await internalUrlOf('h264-aac.mp4');
    const analysis = selectionOf(analyzeProbe(await probe(url)));
    // Seeking past the end: ffmpeg reports "Output file is empty" with rc 0.
    const selection: MediaSelection = {
      ...analysis,
      metadata: { ...analysis.metadata, durationSeconds: 1000 },
    };

    await expect(
      extractThumbnail(url, selection, join(scratch, 'thumbnail.jpg')),
    ).rejects.toBeInstanceOf(FfmpegFailedError);
  });

  it('should fail with FfmpegFailedError when the input cannot be read', async () => {
    const url = (
      await presigner.presignInternalRead(`videos/${randomUUID()}/original`)
    ).url;
    const selection: MediaSelection = {
      idxVideo: 0,
      idxAudio: null,
      metadata: {
        durationSeconds: 2,
        width: 320,
        height: 180,
        videoCodec: 'h264',
        audioCodec: null,
        containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
        bitRate: null,
      },
    };

    await expect(
      buildPlayback(url, selection, join(scratch, 'playback.mp4')),
    ).rejects.toBeInstanceOf(FfmpegFailedError);
  });
});
