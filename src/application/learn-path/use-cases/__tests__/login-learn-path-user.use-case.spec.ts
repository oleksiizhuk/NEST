import { HttpException, UnauthorizedException } from '@nestjs/common';
import {
  INVALID_CREDENTIALS,
  LoginLearnPathUserUseCase,
} from '@application/learn-path/use-cases/login-learn-path-user.use-case';
import { FakeUsers, fakeHasher, fakeTokens } from './learn-path.fakes';

describe('LoginLearnPathUserUseCase', () => {
  const t0 = new Date('2026-12-09T10:00:00Z');
  const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
  let users: FakeUsers;
  let useCase: LoginLearnPathUserUseCase;

  beforeEach(async () => {
    users = new FakeUsers();
    await users.create({
      name: 'Anna',
      nameKey: 'anna',
      passwordHash: 'hash:secret1',
    });
    useCase = new LoginLearnPathUserUseCase(users, fakeHasher, fakeTokens);
  });

  it('logs in case-insensitively and returns token + public user', async () => {
    await expect(
      useCase.execute({ name: ' anna ', password: 'secret1' }, t0),
    ).resolves.toEqual({
      token: 'tok:u1:Anna',
      user: { id: 'u1', name: 'Anna' },
    });
  });

  it('answers a wrong password and an unknown name with the same 401', async () => {
    const wrong = useCase.execute({ name: 'Anna', password: 'nope00' }, t0);
    const unknown = useCase.execute({ name: 'Zed', password: 'secret1' }, t0);
    await expect(wrong).rejects.toThrow(
      new UnauthorizedException(INVALID_CREDENTIALS),
    );
    await expect(unknown).rejects.toThrow(
      new UnauthorizedException(INVALID_CREDENTIALS),
    );
  });

  it('still runs the hash compare for an unknown name', async () => {
    const verify = jest.spyOn(fakeHasher, 'verify');
    await expect(
      useCase.execute({ name: 'Zed', password: 'secret1' }, t0),
    ).rejects.toThrow(UnauthorizedException);
    expect(verify).toHaveBeenCalledWith('secret1', '');
    verify.mockRestore();
  });

  describe('lockout', () => {
    const fail = (now = t0) =>
      useCase.execute({ name: 'Anna', password: 'wrong1' }, now);

    it('locks for 15 minutes after 5 failures, even for the right password', async () => {
      for (let i = 0; i < 5; i++)
        await expect(fail()).rejects.toThrow(UnauthorizedException);

      const locked = useCase.execute(
        { name: 'Anna', password: 'secret1' },
        at(14),
      );
      await expect(locked).rejects.toThrow(HttpException);
      await expect(locked).rejects.toMatchObject({ status: 429 });

      await expect(
        useCase.execute({ name: 'Anna', password: 'secret1' }, at(16)),
      ).resolves.toMatchObject({ user: { name: 'Anna' } });
      expect(users.rows[0]).toMatchObject({
        failedLogins: 0,
        lockedUntil: null,
      });
    });

    it('does not lock after 4 failures, and a success resets the count', async () => {
      for (let i = 0; i < 4; i++)
        await expect(fail()).rejects.toThrow(UnauthorizedException);
      await useCase.execute({ name: 'Anna', password: 'secret1' }, t0);
      for (let i = 0; i < 4; i++)
        await expect(fail()).rejects.toThrow(UnauthorizedException);
      await expect(
        useCase.execute({ name: 'Anna', password: 'secret1' }, t0),
      ).resolves.toBeDefined();
    });

    it('does not check the password while locked', async () => {
      for (let i = 0; i < 5; i++) await fail().catch(() => undefined);
      const verify = jest.spyOn(fakeHasher, 'verify');
      await expect(fail(at(1))).rejects.toMatchObject({ status: 429 });
      expect(verify).not.toHaveBeenCalled();
      verify.mockRestore();
    });

    it('locks only the attacked account', async () => {
      await users.create({
        name: 'Bob',
        nameKey: 'bob',
        passwordHash: 'hash:secret2',
      });
      for (let i = 0; i < 5; i++) await fail().catch(() => undefined);
      await expect(
        useCase.execute({ name: 'Bob', password: 'secret2' }, at(1)),
      ).resolves.toMatchObject({ user: { name: 'Bob' } });
    });
  });
});
