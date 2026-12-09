import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { RegisterLearnPathUserUseCase } from '@application/learn-path/use-cases/register-learn-path-user.use-case';
import { LearnPathConfig } from '@application/learn-path/learn-path.config.interface';
import { FakeUsers, fakeHasher, fakeTokens } from './learn-path.fakes';

describe('RegisterLearnPathUserUseCase', () => {
  let users: FakeUsers;
  const make = (config: Partial<LearnPathConfig> = {}) =>
    new RegisterLearnPathUserUseCase(users, fakeHasher, fakeTokens, {
      invite: '',
      maxUsers: 20,
      ...config,
    });

  beforeEach(() => (users = new FakeUsers()));

  it('creates the user with a hashed password and returns a token', async () => {
    const result = await make().execute({
      name: ' Олег ',
      password: 'secret1',
    });
    expect(result).toEqual({
      token: 'tok:u1:Олег',
      user: { id: 'u1', name: 'Олег' },
    });
    expect(users.rows[0].passwordHash).toBe('hash:secret1');
    expect(users.rows[0].nameKey).toBe('олег');
  });

  it('rejects a name taken in another case with 409', async () => {
    await make().execute({ name: 'Anna', password: 'secret1' });
    await expect(
      make().execute({ name: 'ANNA', password: 'secret2' }),
    ).rejects.toThrow(ConflictException);
    expect(users.rows).toHaveLength(1);
  });

  it('maps a lost race on the unique index to 409', async () => {
    jest.spyOn(users, 'findByNameKey').mockResolvedValueOnce(null);
    jest.spyOn(users, 'create').mockResolvedValueOnce(null);
    await expect(
      make().execute({ name: 'Anna', password: 'secret1' }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects an invalid name with 400', async () => {
    await expect(
      make().execute({ name: 'a@b', password: 'secret1' }),
    ).rejects.toThrow(BadRequestException);
  });

  describe('invite', () => {
    it('requires the invite when LEARN_PATH_INVITE is set', async () => {
      await expect(
        make({ invite: 'let-me-in' }).execute({
          name: 'Anna',
          password: 'secret1',
        }),
      ).rejects.toThrow(new ForbiddenException('invite required'));
    });

    it('rejects a wrong invite', async () => {
      await expect(
        make({ invite: 'let-me-in' }).execute({
          name: 'Anna',
          password: 'secret1',
          invite: 'let-me-out',
        }),
      ).rejects.toThrow(new ForbiddenException('invalid invite'));
      expect(users.rows).toHaveLength(0);
    });

    it('accepts the right invite', async () => {
      await expect(
        make({ invite: 'let-me-in' }).execute({
          name: 'Anna',
          password: 'secret1',
          invite: 'let-me-in',
        }),
      ).resolves.toMatchObject({ user: { name: 'Anna' } });
    });

    it('ignores an invite when none is configured', async () => {
      await expect(
        make().execute({ name: 'Anna', password: 'secret1', invite: 'x' }),
      ).resolves.toMatchObject({ user: { name: 'Anna' } });
    });
  });

  it('refuses new users over LEARN_PATH_MAX_USERS with 403', async () => {
    await make({ maxUsers: 1 }).execute({ name: 'Anna', password: 'secret1' });
    await expect(
      make({ maxUsers: 1 }).execute({ name: 'Bob', password: 'secret1' }),
    ).rejects.toThrow(new ForbiddenException('user limit reached'));
  });
});
