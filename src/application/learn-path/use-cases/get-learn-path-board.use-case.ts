import { Inject, Injectable } from '@nestjs/common';
import { LearnPathPublicUser } from '@domain/learn-path/learn-path-user.entity';
import {
  ILearnPathProgressRepository,
  ILearnPathUserRepository,
  LEARN_PATH_PROGRESS_REPOSITORY,
  LEARN_PATH_USER_REPOSITORY,
} from '@domain/learn-path/learn-path.repository.interface';

export interface LearnPathBoard {
  users: LearnPathPublicUser[];
  progress: { key: string; userId: string; at: string }[];
}

// The board is shared: every signed-in user sees everyone's checkmarks
@Injectable()
export class GetLearnPathBoardUseCase {
  constructor(
    @Inject(LEARN_PATH_USER_REPOSITORY)
    private readonly users: ILearnPathUserRepository,
    @Inject(LEARN_PATH_PROGRESS_REPOSITORY)
    private readonly progress: ILearnPathProgressRepository,
  ) {}

  async execute(): Promise<LearnPathBoard> {
    const [users, progress] = await Promise.all([
      this.users.findAll(),
      this.progress.findAll(),
    ]);
    return {
      users: users.map((u) => u.toPublic()),
      progress: progress.map((p) => ({
        key: p.key,
        userId: p.userId,
        at: p.at.toISOString(),
      })),
    };
  }
}
