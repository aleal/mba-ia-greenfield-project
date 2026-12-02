import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Channel } from '../channels/entities/channel.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { CreateUsersAndChannels1775687773260 } from './migrations/1775687773260-CreateUsersAndChannels';
import { CreateAuthTokens1777579850478 } from './migrations/1777579850478-CreateAuthTokens';
import { CreateVideos1796172359197 } from './migrations/1796172359197-CreateVideos';
import { Video } from '../videos/entities/video.entity';
import { createTestDataSource } from '../test/create-test-data-source';

const MANAGED_TABLES = [
  'users',
  'channels',
  'refresh_tokens',
  'verification_tokens',
  'videos',
];

// Postgres enum types are standalone objects: dropping their tables does not
// remove them, so re-running the migrations would fail with "already exists".
const MANAGED_ENUM_TYPES = [
  'verification_tokens_type_enum',
  'videos_processing_status_enum',
];

describe('Database migrations (integration)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = createTestDataSource(
      [User, Channel, RefreshToken, VerificationToken, Video],
      {
        synchronize: false,
        migrations: [
          CreateUsersAndChannels1775687773260,
          CreateAuthTokens1777579850478,
          CreateVideos1796172359197,
        ],
      },
    );

    await dataSource.initialize();

    // One statement: concurrent DROP ... CASCADE on tables linked by FKs
    // (e.g. videos → channels) deadlock against each other.
    const tables = [...MANAGED_TABLES, 'migrations']
      .map((table) => `"${table}"`)
      .join(', ');
    await dataSource.query(`DROP TABLE IF EXISTS ${tables} CASCADE`);

    for (const enumType of MANAGED_ENUM_TYPES) {
      await dataSource.query(
        `DROP TYPE IF EXISTS "public"."${enumType}" CASCADE`,
      );
    }
  });

  afterAll(async () => {
    // The revert tests undo the last two migrations, leaving tables missing.
    // Re-apply so the shared DB is fully migrated when subsequent suites run.
    await dataSource.runMigrations();
    await dataSource.destroy();
  });

  it('should apply all migrations and create all managed tables', async () => {
    const ranMigrations = await dataSource.runMigrations();

    expect(ranMigrations).toHaveLength(3);

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [MANAGED_TABLES],
    );
    const tableNames = result.map((r) => r.table_name);
    expect(tableNames).toEqual([
      'channels',
      'refresh_tokens',
      'users',
      'verification_tokens',
      'videos',
    ]);
  });

  it('should create the videos enum type and the channel_id FK with NO ACTION', async () => {
    const enumValues = await dataSource.query<{ value: string }[]>(
      `SELECT e.enumlabel AS value FROM pg_enum e
       JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'videos_processing_status_enum'
       ORDER BY e.enumsortorder`,
    );
    expect(enumValues.map((r) => r.value)).toEqual([
      'draft',
      'processing',
      'ready',
      'failed',
    ]);

    const fks = await dataSource.query<
      { foreign_table: string; delete_rule: string }[]
    >(
      `SELECT ccu.table_name AS foreign_table, rc.delete_rule
       FROM information_schema.table_constraints tc
       JOIN information_schema.referential_constraints rc
         ON rc.constraint_name = tc.constraint_name
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name
       WHERE tc.table_name = 'videos'
         AND tc.constraint_type = 'FOREIGN KEY'
         AND kcu.column_name = 'channel_id'`,
    );
    expect(fks).toEqual([
      { foreign_table: 'channels', delete_rule: 'NO ACTION' },
    ]);
  });

  it('should revert CreateVideos and remove the videos table and enum type', async () => {
    await dataSource.undoLastMigration();

    const tables = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'videos'`,
    );
    expect(tables).toHaveLength(0);

    const types = await dataSource.query<{ typname: string }[]>(
      `SELECT typname FROM pg_type WHERE typname = 'videos_processing_status_enum'`,
    );
    expect(types).toHaveLength(0);
  });

  it('should revert CreateAuthTokens and remove token tables', async () => {
    await dataSource.undoLastMigration();

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [['refresh_tokens', 'verification_tokens']],
    );
    expect(result).toHaveLength(0);
  });
});
