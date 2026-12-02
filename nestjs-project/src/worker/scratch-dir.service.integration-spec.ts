import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import workerConfig from '../config/worker.config';
import { ScratchDirService } from './scratch-dir.service';

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe('ScratchDirService (integration)', () => {
  let root: string;
  let module: TestingModule;

  /** Builds the service over `root` and runs the boot hooks (`init`). */
  async function bootService(): Promise<ScratchDirService> {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, load: [workerConfig] })],
      providers: [ScratchDirService],
    })
      .overrideProvider(workerConfig.KEY)
      .useValue({ ...workerConfig(), scratchDir: root })
      .compile();
    await module.init();
    return module.get(ScratchDirService);
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'scratch-'));
  });

  afterEach(async () => {
    await module?.close();
    await rm(root, { recursive: true, force: true });
  });

  it('should wipe files and directories left in the scratch root on boot', async () => {
    await writeFile(join(root, 'stale.mp4'), 'x');
    await mkdir(join(root, `${randomUUID()}-1`, 'nested'), { recursive: true });
    await writeFile(join(root, `.hidden`), 'x');

    await bootService();

    expect(await readdir(root)).toEqual([]);
    expect(await exists(root)).toBe(true);
  });

  it('should create the scratch root on boot when it does not exist', async () => {
    await rm(root, { recursive: true, force: true });

    await bootService();

    expect((await stat(root)).isDirectory()).toBe(true);
  });

  it('should create distinct directories per attempt and remove only the given one', async () => {
    const service = await bootService();
    const videoId = randomUUID();

    const second = await service.create(videoId, 2);
    const third = await service.create(videoId, 3);
    await writeFile(join(second, 'playback.mp4'), 'x');
    await writeFile(join(third, 'playback.mp4'), 'x');

    expect(second).toBe(join(root, `${videoId}-2`));
    expect(third).toBe(join(root, `${videoId}-3`));

    await service.remove(second);

    expect(await exists(second)).toBe(false);
    expect(await exists(join(third, 'playback.mp4'))).toBe(true);
  });

  it('should not fail when removing a directory that no longer exists', async () => {
    const service = await bootService();

    await expect(
      service.remove(join(root, `${randomUUID()}-1`)),
    ).resolves.toBeUndefined();
  });
});
