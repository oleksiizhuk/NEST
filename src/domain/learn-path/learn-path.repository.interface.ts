import { LearnPathUser } from '@domain/learn-path/learn-path-user.entity';
import { LearnPathProgress } from '@domain/learn-path/learn-path-progress.entity';

export const LEARN_PATH_USER_REPOSITORY = 'LEARN_PATH_USER_REPOSITORY';
export const LEARN_PATH_PROGRESS_REPOSITORY = 'LEARN_PATH_PROGRESS_REPOSITORY';

export interface NewLearnPathUser {
  name: string;
  nameKey: string;
  passwordHash: string;
}

export interface ILearnPathUserRepository {
  // null when the name key is already taken (unique index)
  create(user: NewLearnPathUser): Promise<LearnPathUser | null>;
  findByNameKey(nameKey: string): Promise<LearnPathUser | null>;
  findById(id: string): Promise<LearnPathUser | null>;
  findAll(): Promise<LearnPathUser[]>;
  count(): Promise<number>;
  // Atomically adds a failure and returns the new count
  recordFailedLogin(id: string): Promise<number>;
  lock(id: string, until: Date): Promise<void>;
  resetFailedLogins(id: string): Promise<void>;
}

export interface ILearnPathProgressRepository {
  findAll(): Promise<LearnPathProgress[]>;
  countByUser(userId: string): Promise<number>;
  exists(userId: string, key: string): Promise<boolean>;
  // Keeps the first `at` when the entry is already there
  upsert(userId: string, key: string, at: Date): Promise<void>;
  remove(userId: string, key: string): Promise<void>;
}
