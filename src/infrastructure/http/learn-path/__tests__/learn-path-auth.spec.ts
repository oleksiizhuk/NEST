import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtLearnPathTokenService } from '@infrastructure/learn-path/jwt-learn-path-token.service';
import { learnPathConfig } from '@infrastructure/learn-path/learn-path.config';
import { LearnPathGuard } from '@infrastructure/http/learn-path/learn-path.guard';
import { JwtStrategy } from '@infrastructure/http/auth/strategies/jwt.strategy';
import { JwtTokenService } from '@infrastructure/http/auth/utils/jwt-token.service';
import { PmAdminAuth } from '@infrastructure/http/pm-admin/pm-admin.auth';
import { User } from '@domain/user/user.entity';

const SECRET = 's3cret';
const config = (values: Record<string, string>) =>
  ({ get: (k: string) => values[k] } as any);

describe('learn-path tokens', () => {
  const OLD = process.env.JWT_SECRET;
  beforeAll(() => (process.env.JWT_SECRET = SECRET));
  afterAll(() => (process.env.JWT_SECRET = OLD));

  const jwt = new JwtService({});
  const tokens = () => new JwtLearnPathTokenService(jwt);

  it('issues a 90-day typ "learn-path" token and verifies it', () => {
    const token = tokens().issue({ userId: 'abc', name: 'Анна' });
    const payload = jwt.decode(token) as Record<string, number | string>;
    expect(payload).toMatchObject({
      sub: 'abc',
      name: 'Анна',
      typ: 'learn-path',
    });
    expect(Number(payload.exp) - Number(payload.iat)).toBe(90 * 24 * 3600);
    expect(tokens().verify(token)).toEqual({ userId: 'abc', name: 'Анна' });
  });

  it('does not accept e-commerce or admin tokens', () => {
    const shop = new JwtTokenService(new JwtService({ secret: SECRET })).issue({
      userId: 'abc',
      email: 'a@b.c',
    });
    const admin = jwt.sign(
      { sub: '42', typ: 'pm-admin', v: 0 },
      { secret: SECRET },
    );
    expect(tokens().verify(shop.accessToken)).toBeNull();
    expect(tokens().verify(shop.refreshToken)).toBeNull();
    expect(tokens().verify(admin)).toBeNull();
  });

  it('rejects another secret, an expired token and garbage', () => {
    const forged = jwt.sign({ sub: 'abc', typ: 'learn-path' }, { secret: 'x' });
    const expired = jwt.sign(
      {
        sub: 'abc',
        typ: 'learn-path',
        exp: Math.floor(Date.now() / 1000) - 10,
      },
      { secret: SECRET },
    );
    expect(tokens().verify(forged)).toBeNull();
    expect(tokens().verify(expired)).toBeNull();
    expect(tokens().verify('not-a-jwt')).toBeNull();
  });

  describe('the other guards refuse a learn-path token', () => {
    it('JwtStrategy (user API) rejects it', async () => {
      const repo = {
        findByEmail: jest
          .fn()
          .mockResolvedValue(new User('42', 'J', 'D', 30, 'a@b.c', 'h', null)),
      };
      const payload = jwt.decode(tokens().issue({ userId: '42', name: 'A' }));
      await expect(
        new JwtStrategy(repo as any).validate(payload as any),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('PmAdminAuth rejects it even when sub is the owner id', async () => {
      const auth = new PmAdminAuth(
        config({ JWT_SECRET: SECRET, TELEGRAM_OWNER_ID: '42' }),
        jwt,
        {} as any,
        { sessionEpoch: async () => 0 } as any,
        {} as any,
        {} as any,
        {} as any,
        { isAdmin: async () => true } as any,
      );
      const owner = jwt.sign(
        { sub: '42', typ: 'pm-admin', v: 0 },
        { secret: SECRET },
      );
      await expect(auth.verify(owner)).resolves.toBe(42);
      await expect(
        auth.verify(tokens().issue({ userId: '42', name: 'A' })),
      ).resolves.toBeNull();
    });
  });
});

describe('LearnPathGuard', () => {
  const verify = { execute: jest.fn() };
  const guard = new LearnPathGuard(verify as any);
  const ctx = (authorization?: string) => {
    const req: Record<string, unknown> = { headers: { authorization } };
    return {
      req,
      context: { switchToHttp: () => ({ getRequest: () => req }) } as any,
    };
  };

  beforeEach(() => verify.execute.mockReset());

  it('puts the verified user on the request', async () => {
    verify.execute.mockResolvedValue({ id: 'u1', name: 'Anna' });
    const { req, context } = ctx('Bearer tok');
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify.execute).toHaveBeenCalledWith('tok');
    expect(req.learnPathUser).toEqual({ id: 'u1', name: 'Anna' });
  });

  it('answers 401 without a bearer token or for a rejected one', async () => {
    verify.execute.mockResolvedValue(null);
    await expect(guard.canActivate(ctx().context)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(guard.canActivate(ctx('Basic x').context)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(guard.canActivate(ctx('Bearer bad').context)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

describe('learnPathConfig', () => {
  it('defaults to no invite and 20 users', () => {
    expect(learnPathConfig(config({}))).toEqual({ invite: '', maxUsers: 20 });
  });

  it('reads the invite and the cap, ignoring a bad cap', () => {
    expect(
      learnPathConfig(
        config({ LEARN_PATH_INVITE: ' abc ', LEARN_PATH_MAX_USERS: '5' }),
      ),
    ).toEqual({ invite: 'abc', maxUsers: 5 });
    expect(
      learnPathConfig(config({ LEARN_PATH_MAX_USERS: 'lots' })).maxUsers,
    ).toBe(20);
    expect(
      learnPathConfig(config({ LEARN_PATH_MAX_USERS: '0' })).maxUsers,
    ).toBe(0);
  });
});
