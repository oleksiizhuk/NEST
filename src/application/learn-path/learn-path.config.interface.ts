export const LEARN_PATH_CONFIG = 'LEARN_PATH_CONFIG';

export const DEFAULT_MAX_USERS = 20;

export interface LearnPathConfig {
  // Empty = registration open to anyone (still capped by maxUsers)
  invite: string;
  // 0 = registration closed
  maxUsers: number;
}
