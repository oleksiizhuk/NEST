import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  MAX_PROGRESS_PER_USER,
  PROGRESS_KEY_MAX,
  PROGRESS_KEY_PATTERN,
} from '@domain/learn-path/learn-path-progress.entity';
import {
  ILearnPathProgressRepository,
  LEARN_PATH_PROGRESS_REPOSITORY,
} from '@domain/learn-path/learn-path.repository.interface';

export interface SetLearnPathProgressDto {
  key: string;
  done: boolean;
}

@Injectable()
export class SetLearnPathProgressUseCase {
  constructor(
    @Inject(LEARN_PATH_PROGRESS_REPOSITORY)
    private readonly progress: ILearnPathProgressRepository,
  ) {}

  // Idempotent: checking twice keeps the first time, unchecking a missing
  // entry is a no-op
  async execute(
    userId: string,
    dto: SetLearnPathProgressDto,
    now = new Date(),
  ): Promise<{ ok: true }> {
    const { key, done } = dto;
    if (
      typeof key !== 'string' ||
      key.length > PROGRESS_KEY_MAX ||
      !PROGRESS_KEY_PATTERN.test(key)
    )
      throw new BadRequestException('invalid key');

    if (!done) {
      await this.progress.remove(userId, key);
      return { ok: true };
    }

    if (
      (await this.progress.countByUser(userId)) >= MAX_PROGRESS_PER_USER &&
      !(await this.progress.exists(userId, key))
    )
      throw new BadRequestException(
        `progress limit reached (${MAX_PROGRESS_PER_USER} entries)`,
      );

    await this.progress.upsert(userId, key, now);
    return { ok: true };
  }
}
