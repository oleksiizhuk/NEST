import { PastTip } from '@application/tech-watch/tech-advisor.interface';

export const TECH_WATCH_STORE = 'TECH_WATCH_STORE';

export interface ITechWatchStore {
  // Of these item keys, the ones no earlier tip run was shown
  unseen(keys: string[]): Promise<string[]>;
  // Items a sent tip was chosen from: they are not offered again
  markSeen(keys: string[], now: Date): Promise<void>;
  // Newest first
  recentTips(limit: number): Promise<PastTip[]>;
  saveTip(tip: PastTip): Promise<void>;
  // True for one run at a time, so a cron delivered twice sends one tip. A
  // lock older than `staleMs` belongs to a run that died and is taken over
  claimRun(now: Date, staleMs: number): Promise<boolean>;
  releaseRun(): Promise<void>;
}
