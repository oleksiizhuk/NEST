import { FeedItem } from '@application/tech-watch/tech-feed.interface';

export const TECH_ADVISOR = 'TECH_ADVISOR';

// The model answers with this alone when no item is worth an advice
export const NOTHING_MARKER = 'NOTHING';

export interface PastTip {
  title: string;
  sentAt: Date;
}

export interface TipRequest {
  model: string;
  now: Date;
  // New items, already capped and cut for the prompt
  items: FeedItem[];
  // The reader's stack in free text; empty = a generic RN / Expo / Claude developer
  profile: string;
  // What was already advised, newest first, so the subject is not repeated
  pastTips: PastTip[];
}

export interface TipDraft {
  // The answer as written: the message, or NOTHING_MARKER. Empty when the
  // model gave no usable answer (see `problem`)
  text: string;
  problem?: 'refused' | 'truncated';
  // Web searches the model ran
  searches: number;
}

export interface ITechAdvisor {
  // One model call. Throws the provider's error as is, so the caller can
  // tell a used-up spend limit from a real failure
  advise(request: TipRequest): Promise<TipDraft>;
}
