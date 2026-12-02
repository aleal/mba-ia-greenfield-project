import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { StoragePresignerService } from '../../storage/storage-presigner.service';
import {
  clearTestBucket,
  createStorageTestingModule,
  createTestS3Client,
  ensureTestBucket,
  TEST_BUCKET,
} from '../../test/storage';
import { FfprobeFailedError, probe } from './ffprobe';
import { analyzeProbe } from './probe-analysis';

const FIXTURES_DIR = join(__dirname, '../../../test/fixtures/video');

describe('probe + analyzeProbe (integration)', () => {
  let s3: S3Client;
  let module: TestingModule;
  let presigner: StoragePresignerService;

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

  /** Stores a fixture in the test bucket and returns its internal URL. */
  async function internalUrlOf(fixture: string): Promise<string> {
    const key = `videos/${randomUUID()}/original`;
    await s3.send(
      new PutObjectCommand({
        Bucket: TEST_BUCKET,
        Key: key,
        Body: await readFile(join(FIXTURES_DIR, fixture)),
      }),
    );
    return (await presigner.presignInternalRead(key)).url;
  }

  it('should accept h264-aac.mp4 with its metadata', async () => {
    const result = analyzeProbe(
      await probe(await internalUrlOf('h264-aac.mp4')),
    );

    expect(result).toMatchObject({
      accepted: true,
      metadata: {
        containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
        videoCodec: 'h264',
        audioCodec: 'aac',
        width: 320,
        height: 180,
      },
    });
    if (!result.accepted) throw new Error('expected accepted');
    expect(result.idxAudio).not.toBeNull();
    expect(result.metadata.durationSeconds).toBeCloseTo(2, 1);
    expect(result.metadata.bitRate).toBeGreaterThan(0);
  });

  it('should accept vp9-opus.webm as matroska,webm with vp9 and opus', async () => {
    const result = analyzeProbe(
      await probe(await internalUrlOf('vp9-opus.webm')),
    );

    expect(result).toMatchObject({
      accepted: true,
      metadata: {
        containerFormat: 'matroska,webm',
        videoCodec: 'vp9',
        audioCodec: 'opus',
      },
    });
  });

  it.each(['audio-only.m4a', 'cover-art-only.m4a'])(
    'should reject %s with NO_VIDEO_STREAM',
    async (fixture) => {
      const result = analyzeProbe(await probe(await internalUrlOf(fixture)));

      expect(result).toEqual({ accepted: false, code: 'NO_VIDEO_STREAM' });
    },
  );

  it('should reject image.jpg with UNSUPPORTED_FORMAT', async () => {
    const result = analyzeProbe(await probe(await internalUrlOf('image.jpg')));

    expect(result).toEqual({ accepted: false, code: 'UNSUPPORTED_FORMAT' });
  });

  it('should fail with FfprobeFailedError on truncated.mp4', async () => {
    const url = await internalUrlOf('truncated.mp4');

    await expect(probe(url)).rejects.toBeInstanceOf(FfprobeFailedError);
  });

  it('should fail with FfprobeFailedError when the object does not exist', async () => {
    const url = (
      await presigner.presignInternalRead(`videos/${randomUUID()}/original`)
    ).url;

    await expect(probe(url)).rejects.toBeInstanceOf(FfprobeFailedError);
  });
});
