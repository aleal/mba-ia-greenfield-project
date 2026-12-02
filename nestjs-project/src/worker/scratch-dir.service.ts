import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import workerConfig from '../config/worker.config';

/**
 * Per-job scratch directories under `WORKER_SCRATCH_DIR`. The whole content
 * is wiped on boot (leftovers of a crashed job) and each job removes its own
 * directory in `finally`.
 */
@Injectable()
export class ScratchDirService implements OnModuleInit {
  private readonly logger = new Logger(ScratchDirService.name);

  constructor(
    @Inject(workerConfig.KEY)
    private readonly config: ConfigType<typeof workerConfig>,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.clear();
  }

  /** Removes every entry of the scratch root, keeping the root itself. */
  async clear(): Promise<void> {
    const root = this.config.scratchDir;
    await mkdir(root, { recursive: true });
    const entries = await readdir(root);
    await Promise.all(
      entries.map((entry) =>
        rm(join(root, entry), { recursive: true, force: true }),
      ),
    );
    if (entries.length > 0) {
      this.logger.log(`Scratch cleared: ${entries.length} leftover entries`);
    }
  }

  /** Creates `{scratchDir}/{videoId}-{attempt}/` and returns its path. */
  async create(videoId: string, attempt: number): Promise<string> {
    const dir = join(this.config.scratchDir, `${videoId}-${attempt}`);
    await mkdir(dir, { recursive: true });
    return dir;
  }

  /** Removes one job directory (no-op when it does not exist). */
  async remove(dir: string): Promise<void> {
    await rm(dir, { recursive: true, force: true });
  }
}
