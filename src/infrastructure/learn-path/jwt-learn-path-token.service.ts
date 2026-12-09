import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ILearnPathTokenService,
  LearnPathTokenSubject,
} from '@application/learn-path/learn-path-token.interface';
import { getJwtSecret } from '@infrastructure/http/auth/constants/constants';

export const LEARN_PATH_TYP = 'learn-path';
export const LEARN_PATH_TOKEN_TTL = '90d';

interface LearnPathJwtPayload {
  sub: string;
  name: string;
  typ: typeof LEARN_PATH_TYP;
}

// Signed with JWT_SECRET like the user API and admin sessions, told apart
// by typ: the user API takes only "access", the admin only "pm-admin", and
// this service only "learn-path".
@Injectable()
export class JwtLearnPathTokenService implements ILearnPathTokenService {
  constructor(private readonly jwt: JwtService) {}

  issue({ userId, name }: LearnPathTokenSubject): string {
    const payload: LearnPathJwtPayload = {
      sub: userId,
      name,
      typ: LEARN_PATH_TYP,
    };
    return this.jwt.sign(payload, {
      secret: getJwtSecret(),
      expiresIn: LEARN_PATH_TOKEN_TTL,
    });
  }

  verify(token: string): LearnPathTokenSubject | null {
    try {
      const payload = this.jwt.verify<Partial<LearnPathJwtPayload>>(token, {
        secret: getJwtSecret(),
      });
      return payload.typ === LEARN_PATH_TYP &&
        typeof payload.sub === 'string' &&
        payload.sub
        ? { userId: payload.sub, name: String(payload.name ?? '') }
        : null;
    } catch {
      return null;
    }
  }
}
