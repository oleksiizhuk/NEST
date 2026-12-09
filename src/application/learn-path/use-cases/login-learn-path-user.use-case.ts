import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  LOCK_MS,
  LearnPathUser,
  MAX_FAILED_LOGINS,
} from '@domain/learn-path/learn-path-user.entity';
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
import { LearnPathAuthResult } from '@application/learn-path/learn-path-auth.result';

export interface LoginLearnPathUserDto {
  name: string;
  password: string;
}

export const INVALID_CREDENTIALS = 'invalid name or password';
export const LOCKED = 'too many failed attempts, try again in 15 minutes';

@Injectable()
export class LoginLearnPathUserUseCase {
  constructor(
    @Inject(LEARN_PATH_USER_REPOSITORY)
    private readonly users: ILearnPathUserRepository,
    @Inject(PASSWORD_HASHER)
    private readonly hasher: IPasswordHasher,
    @Inject(LEARN_PATH_TOKEN_SERVICE)
    private readonly tokens: ILearnPathTokenService,
  ) {}

  async execute(
    dto: LoginLearnPathUserDto,
    now = new Date(),
  ): Promise<LearnPathAuthResult> {
    const normalized = LearnPathUser.normalizeName(dto.name);
    const user = normalized
      ? await this.users.findByNameKey(normalized.key)
      : null;

    // A locked account is not even checked, so guessing gains nothing
    if (user?.isLocked(now))
      throw new HttpException(LOCKED, HttpStatus.TOO_MANY_REQUESTS);

    // verify() runs a bcrypt compare even without a user, so timing does
    // not reveal which names exist
    const valid = await this.hasher.verify(
      dto.password,
      user?.passwordHash ?? '',
    );
    if (!user || !valid) {
      if (user) {
        const failures = await this.users.recordFailedLogin(user.id);
        if (failures >= MAX_FAILED_LOGINS)
          await this.users.lock(user.id, new Date(now.getTime() + LOCK_MS));
      }
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (user.failedLogins > 0 || user.lockedUntil)
      await this.users.resetFailedLogins(user.id);

    return {
      token: this.tokens.issue({ userId: user.id, name: user.name }),
      user: user.toPublic(),
    };
  }
}
