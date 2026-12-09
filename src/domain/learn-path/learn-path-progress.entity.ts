export const PROGRESS_KEY_MAX = 120;
export const PROGRESS_KEY_PATTERN = /^[A-Za-z0-9:#._-]+$/;
export const MAX_PROGRESS_PER_USER = 5000;

export interface LearnPathProgress {
  userId: string;
  key: string;
  at: Date;
}
