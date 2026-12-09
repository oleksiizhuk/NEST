import { LearnPathUser } from '@domain/learn-path/learn-path-user.entity';
import { LearnPathProgress } from '@domain/learn-path/learn-path-progress.entity';
import {
  ILearnPathProgressRepository,
  ILearnPathUserRepository,
  NewLearnPathUser,
} from '@domain/learn-path/learn-path.repository.interface';
import { IPasswordHasher } from '@application/auth/password-hasher.interface';
import {
  ILearnPathTokenService,
  LearnPathTokenSubject,
} from '@application/learn-path/learn-path-token.interface';

// In-memory stand-ins that behave like the Mongo repositories, unique
// indexes included
export class FakeUsers implements ILearnPathUserRepository {
  rows: LearnPathUser[] = [];
  private seq = 0;

  async create(u: NewLearnPathUser) {
    if (this.rows.some((r) => r.nameKey === u.nameKey)) return null;
    const user = new LearnPathUser(
      `u${++this.seq}`,
      u.name,
      u.nameKey,
      u.passwordHash,
      0,
      null,
    );
    this.rows.push(user);
    return user;
  }
  async findByNameKey(key: string) {
    return this.rows.find((r) => r.nameKey === key) ?? null;
  }
  async findById(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async findAll() {
    return [...this.rows];
  }
  async count() {
    return this.rows.length;
  }
  private patch(id: string, p: Partial<LearnPathUser>) {
    this.rows = this.rows.map((r) =>
      r.id === id
        ? new LearnPathUser(
            r.id,
            r.name,
            r.nameKey,
            r.passwordHash,
            p.failedLogins ?? r.failedLogins,
            p.lockedUntil !== undefined ? p.lockedUntil : r.lockedUntil,
          )
        : r,
    );
  }
  async recordFailedLogin(id: string) {
    const failed = ((await this.findById(id))?.failedLogins ?? 0) + 1;
    this.patch(id, { failedLogins: failed });
    return failed;
  }
  async lock(id: string, until: Date) {
    this.patch(id, { lockedUntil: until, failedLogins: 0 });
  }
  async resetFailedLogins(id: string) {
    this.patch(id, { failedLogins: 0, lockedUntil: null });
  }
}

export class FakeProgress implements ILearnPathProgressRepository {
  rows: LearnPathProgress[] = [];
  async findAll() {
    return [...this.rows];
  }
  async countByUser(userId: string) {
    return this.rows.filter((r) => r.userId === userId).length;
  }
  async exists(userId: string, key: string) {
    return this.rows.some((r) => r.userId === userId && r.key === key);
  }
  async upsert(userId: string, key: string, at: Date) {
    if (!(await this.exists(userId, key))) this.rows.push({ userId, key, at });
  }
  async remove(userId: string, key: string) {
    this.rows = this.rows.filter(
      (r) => !(r.userId === userId && r.key === key),
    );
  }
}

// "hash:<plain>" stands in for bcrypt
export const fakeHasher: IPasswordHasher = {
  hash: async (plain) => `hash:${plain}`,
  verify: async (plain, stored) => !!stored && stored === `hash:${plain}`,
  isLegacy: () => false,
};

export const fakeTokens: ILearnPathTokenService = {
  issue: ({ userId, name }: LearnPathTokenSubject) => `tok:${userId}:${name}`,
  verify: (token) => {
    const [tag, userId, name] = token.split(':');
    return tag === 'tok' && userId ? { userId, name } : null;
  },
};
