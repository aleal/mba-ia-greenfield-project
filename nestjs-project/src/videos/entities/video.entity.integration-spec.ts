import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoProcessingStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  let counter = 0;
  async function createChannel(): Promise<Channel> {
    const n = ++counter;
    const user = await dataSource.getRepository(User).save({
      email: `video_entity_${n}@example.com`,
      password: 'hashed',
    });
    return dataSource.getRepository(Channel).save({
      name: `Channel ${n}`,
      nickname: `video-entity-${n}`,
      user_id: user.id,
    });
  }

  function slug(): string {
    return randomUUID().replace(/-/g, '').slice(0, 11);
  }

  function draft(overrides: Partial<Video> = {}): Partial<Video> {
    const id = randomUUID();
    return {
      id,
      slug: slug(),
      channel_id: channel.id,
      title: 'My video',
      upload_id: 'upload-id',
      declared_size_bytes: 1024,
      original_key: `videos/${id}/original`,
      ...overrides,
    };
  }

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannel();
  });

  it('should default processing_status to draft and processing_attempt to 0', async () => {
    const { id } = await videoRepository.save(draft());

    const saved = await videoRepository.findOneByOrFail({ id });
    expect(saved.processing_status).toBe(VideoProcessingStatus.DRAFT);
    expect(saved.processing_attempt).toBe(0);
  });

  it('should reject a second video with the same slug', async () => {
    await videoRepository.save(draft({ slug: 'dupSlug0001' }));

    await expect(
      videoRepository.insert(draft({ slug: 'dupSlug0001' })),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('should reject a channel_id that does not exist', async () => {
    await expect(
      videoRepository.insert(draft({ channel_id: randomUUID() })),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('should refuse to delete a channel that still has videos (NO ACTION)', async () => {
    await videoRepository.save(draft());

    await expect(
      dataSource.query('DELETE FROM "channels" WHERE id = $1', [channel.id]),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it.each(['upload_id', 'declared_size_bytes', 'original_key'] as const)(
    'should reject a video without %s (not null)',
    async (column) => {
      await expect(
        videoRepository.insert(draft({ [column]: null })),
      ).rejects.toMatchObject({ code: '23502' });
    },
  );

  it('should accept null size_bytes, output keys and metadata', async () => {
    const { id } = await videoRepository.save(
      draft({
        size_bytes: null,
        playback_key: null,
        thumbnail_key: null,
        duration_seconds: null,
        width: null,
        height: null,
        video_codec: null,
        audio_codec: null,
        container_format: null,
        bit_rate: null,
      }),
    );

    const saved = await videoRepository.findOneByOrFail({ id });
    expect(saved).toMatchObject({
      size_bytes: null,
      playback_key: null,
      thumbnail_key: null,
      duration_seconds: null,
      width: null,
      height: null,
      video_codec: null,
      audio_codec: null,
      container_format: null,
      bit_rate: null,
    });
  });

  it('should round duration_seconds to 3 decimal places', async () => {
    const { id } = await videoRepository.save(
      draft({ duration_seconds: 2.0456 }),
    );

    const saved = await videoRepository.findOneByOrFail({ id });
    expect(saved.duration_seconds).toBe(2.046);
  });

  it('should read bigint sizes above 2^32 back as numbers', async () => {
    const tenGiB = 10 * 1024 ** 3;
    const { id } = await videoRepository.save(
      draft({ declared_size_bytes: tenGiB, size_bytes: tenGiB }),
    );

    const saved = await videoRepository.findOneByOrFail({ id });
    expect(saved.declared_size_bytes).toBe(tenGiB);
    expect(saved.size_bytes).toBe(tenGiB);
  });
});
