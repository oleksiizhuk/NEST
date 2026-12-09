import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { LearnPathUser } from '@domain/learn-path/learn-path-user.entity';
import {
  ILearnPathUserRepository,
  LEARN_PATH_USER_REPOSITORY,
} from '@domain/learn-path/learn-path.repository.interface';
import {
  IPasswordHasher,
  PASSWORD_HASHER,
} from '@application/auth/password-hasher.interface';
import {
  ILearnPathTokenService,
  LEARN_PATH_TOKEN_SERVICE,
} from '@application/learn-path/learn-path-token.interface';
import {
  LEARN_PATH_CONFIG,
  LearnPathConfig,
} from '@application/learn-path/learn-path.config.interface';
import { LearnPathAuthResult } from '@application/learn-path/learn-path-auth.result';
import { inviteMatches } from '@application/learn-path/invite';

export interface RegisterLearnPathUserDto {
  name: string;
  password: string;
  invite?: string;
}

export const INVALID_NAME =
  'name must be 2-32 letters, digits, spaces or _ - . characters';

@Injectable()
export class RegisterLearnPathUserUseCase {
  constructor(
    @Inject(LEARN_PATH_USER_REPOSITORY)
    private readonly users: ILearnPathUserRepository,
    @Inject(PASSWORD_HASHER)
    private readonly hasher: IPasswordHasher,
    @Inject(LEARN_PATH_TOKEN_SERVICE)
    private readonly tokens: ILearnPathTokenService,
    @Inject(LEARN_PATH_CONFIG)
    private readonly config: LearnPathConfig,
  ) {}

  async execute(dto: RegisterLearnPathUserDto): Promise<LearnPathAuthResult> {
    if (this.config.invite) {
      if (!dto.invite) throw new ForbiddenException('invite required');
      if (!inviteMatches(dto.invite, this.config.invite))
        throw new ForbiddenException('invalid invite');
    }

    const normalized = LearnPathUser.normalizeName(dto.name);
    if (!normalized) throw new BadRequestException(INVALID_NAME);

    if ((await this.users.count()) >= this.config.maxUsers)
      throw new ForbiddenException('user limit reached');
    if (await this.users.findByNameKey(normalized.key))
      throw new ConflictException('name already taken');

    // The unique index on nameKey settles a race between two registrations
    const user = await this.users.create({
      name: normalized.name,
      nameKey: normalized.key,
      passwordHash: await this.hasher.hash(dto.password),
    });
    if (!user) throw new ConflictException('name already taken');

    return {
      token: this.tokens.issue({ userId: user.id, name: user.name }),
      user: user.toPublic(),
    };
  }
}
