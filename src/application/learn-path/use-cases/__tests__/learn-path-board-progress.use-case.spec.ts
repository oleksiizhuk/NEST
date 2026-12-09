import { BadRequestException } from '@nestjs/common';
import { GetLearnPathBoardUseCase } from '@application/learn-path/use-cases/get-learn-path-board.use-case';
import { SetLearnPathProgressUseCase } from '@application/learn-path/use-cases/set-learn-path-progress.use-case';
import { VerifyLearnPathSessionUseCase } from '@application/learn-path/use-cases/verify-learn-path-session.use-case';
import { MAX_PROGRESS_PER_USER } from '@domain/learn-path/learn-path-progress.entity';
import { FakeProgress, FakeUsers, fakeTokens } from './learn-path.fakes';

const t0 = new Date('2026-12-09T10:00:00Z');
const t1 = new Date('2026-12-10T10:00:00Z');

describe('SetLearnPathProgressUseCase', () => {
  let progress: FakeProgress;
  let useCase: SetLearnPathProgressUseCase;
  beforeEach(() => {
    progress = new FakeProgress();
    useCase = new SetLearnPathProgressUseCase(progress);
  });

  it('checks and unchecks idempotently, keeping the first time', async () => {
    const key = 'habit:gym:2026-12-09';
    await expect(
      useCase.execute('u1', { key, done: true }, t0),
    ).resolves.toEqual({
      ok: true,
    });
    await useCase.execute('u1', { key, done: true }, t1);
    expect(progress.rows).toEqual([{ userId: 'u1', key, at: t0 }]);

    await useCase.execute('u1', { key, done: false }, t1);
    await expect(
      useCase.execute('u1', { key, done: false }, t1),
    ).resolves.toEqual({ ok: true });
    expect(progress.rows).toEqual([]);
  });

  it.each(['', 'has space', 'x'.repeat(121), 'кириллица', 'a/b'])(
    'rejects key %p',
    async (key) => {
      await expect(
        useCase.execute('u1', { key, done: true }, t0),
      ).rejects.toThrow(BadRequestException);
    },
  );

  it('accepts the documented key shapes', async () => {
    for (const key of [
      'rn-monorepo-init',
      'rn-monorepo-init#2',
      'x'.repeat(120),
    ])
      await useCase.execute('u1', { key, done: true }, t0);
    expect(progress.rows).toHaveLength(3);
  });

  it('caps new entries per user but still allows re-checking and unchecking', async () => {
    jest
      .spyOn(progress, 'countByUser')
      .mockResolvedValue(MAX_PROGRESS_PER_USER);
    await expect(
      useCase.execute('u1', { key: 'new-step', done: true }, t0),
    ).rejects.toThrow(BadRequestException);

    progress.rows.push({ userId: 'u1', key: 'old-step', at: t0 });
    await expect(
      useCase.execute('u1', { key: 'old-step', done: true }, t1),
    ).resolves.toEqual({ ok: true });
    await expect(
      useCase.execute('u1', { key: 'old-step', done: false }, t1),
    ).resolves.toEqual({ ok: true });
  });
});

describe('GetLearnPathBoardUseCase', () => {
  it("returns everyone's users and progress with ISO times, no hashes", async () => {
    const users = new FakeUsers();
    const progress = new FakeProgress();
    await users.create({ name: 'Anna', nameKey: 'anna', passwordHash: 'h' });
    await users.create({ name: 'Bob', nameKey: 'bob', passwordHash: 'h' });
    progress.rows.push({ userId: 'u2', key: 'rn-monorepo-init', at: t0 });

    await expect(
      new GetLearnPathBoardUseCase(users, progress).execute(),
    ).resolves.toEqual({
      users: [
        { id: 'u1', name: 'Anna' },
        { id: 'u2', name: 'Bob' },
      ],
      progress: [
        {
          key: 'rn-monorepo-init',
          userId: 'u2',
          at: '2026-12-09T10:00:00.000Z',
        },
      ],
    });
  });
});

describe('VerifyLearnPathSessionUseCase', () => {
  it('accepts a valid token of an existing user', async () => {
    const users = new FakeUsers();
    await users.create({ name: 'Anna', nameKey: 'anna', passwordHash: 'h' });
    await expect(
      new VerifyLearnPathSessionUseCase(users, fakeTokens).execute(
        'tok:u1:Anna',
      ),
    ).resolves.toEqual({ id: 'u1', name: 'Anna' });
  });

  it('rejects a token whose user no longer exists', async () => {
    await expect(
      new VerifyLearnPathSessionUseCase(new FakeUsers(), fakeTokens).execute(
        'tok:u1:Anna',
      ),
    ).resolves.toBeNull();
  });

  it('rejects an invalid or missing token', async () => {
    const useCase = new VerifyLearnPathSessionUseCase(
      new FakeUsers(),
      fakeTokens,
    );
    await expect(useCase.execute('garbage')).resolves.toBeNull();
    await expect(useCase.execute('')).resolves.toBeNull();
  });
});
