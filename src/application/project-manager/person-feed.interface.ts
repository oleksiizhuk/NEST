import { Stage } from '@application/project-manager/stages';
import { QaVerdict } from '@application/project-manager/qa-returns';

export const PERSON_FEED = 'PERSON_FEED';
export const PERSON_FEED_STORE = 'PERSON_FEED_STORE';

// Personal mode: what happened on one person's tickets — who moved them
// where and who wrote what. Read ticket by ticket from the tracker (status
// history and comments are per ticket there), so every read has a budget.

export interface TrailMove {
  id: string;
  at: string;
  by: string;
  byPerson: boolean;
  from: string;
  to: string;
  fromStage: Stage;
  toStage: Stage;
}

export interface TrailComment {
  id: string;
  at: string;
  by: string;
  byPerson: boolean;
  // Plain text; mentions read as names
  text: string;
  mentionsPerson: boolean;
}

export interface TicketTrail {
  key: string;
  title: string;
  status: string;
  // The person is an assignee now
  assigned: boolean;
  // …or reported it: an answer there is an answer to them
  created: boolean;
  updated: string;
  // Oldest first. Empty for someone else's ticket: only its comments are
  // read, to find a mention
  moves: TrailMove[];
  comments: TrailComment[];
}

export interface FeedRead {
  trails: TicketTrail[];
  // Where the next read starts (ISO): the last ticket read, or the newest
  // change seen when everything was read
  cursor: string;
  // The budget ran out before every changed ticket was read
  more: boolean;
}

export interface IPersonFeed {
  isConfigured(): boolean;
  // Tickets changed after `since`, oldest change first, until `budget`
  // tracker requests are spent. Someone else's ticket is read only when it
  // changed after `othersSince` (a mention older than that is old news).
  read(
    person: string,
    since: Date,
    options: { budget: number; othersSince: Date },
  ): Promise<FeedRead>;
}

export interface FeedState {
  person: string;
  cursor: Date;
  // Events before this are history (the first run reads a month back to
  // learn the returns, and must not announce a month of comments)
  notifyFrom: Date;
}

export interface IPersonFeedStore {
  state(person: string): Promise<FeedState | null>;
  saveState(state: FeedState): Promise<void>;
  // Replaces what is known about these tickets: each read brings a ticket's
  // whole history, so its verdicts are rewritten, not appended
  saveVerdicts(
    person: string,
    keys: string[],
    verdicts: QaVerdict[],
  ): Promise<void>;
  // Newest first
  verdictsSince(person: string, since: Date): Promise<QaVerdict[]>;
}
