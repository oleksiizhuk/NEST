import { Inject, Injectable } from '@nestjs/common';
import { LearnPathPublicUser } from '@domain/learn-path/learn-path-user.entity';
import {
  ILearnPathUserRepository,
  LEARN_PATH_USER_REPOSITORY,
} from '@domain/learn-path/learn-path.repository.interface';
import {
  ILearnPathTokenService,
  LEARN_PATH_TOKEN_SERVICE,
} from '@application/learn-path/learn-path-token.interface';

@Injectable()
export class VerifyLearnPathSessionUseCase {
  constructor(
    @Inject(LEARN_PATH_USER_REPOSITORY)
    private readonly users: ILearnPathUserRepository,
    @Inject(LEARN_PATH_TOKEN_SERVICE)
    private readonly tokens: ILearnPathTokenService,
  ) {}

  // The caller when the token is a valid learn-path token of a user that
  // still exists, else null
  async execute(token: string): Promise<LearnPathPublicUser | null> {
    if (!token) return null;
    const subject = this.tokens.verify(token);
    if (!subject) return null;
    const user = await this.users.findById(subject.userId);
    return user ? user.toPublic() : null;
  }
}
