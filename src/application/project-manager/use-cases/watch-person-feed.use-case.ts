import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  IPmConfig,
  PM_CONFIG,
} from '@application/project-manager/pm.config.interface';
import { PmRuntimeConfig } from '@application/project-manager/pm-runtime-config';
import {
  IAlertLog,
  PM_ALERT_LOG,
} from '@application/project-manager/alert-log.interface';
import {
  ITelegramGateway,
  TELEGRAM_GATEWAY,
} from '@application/telegram/telegram.gateway.interface';
import {
  FeedState,
  IPersonFeed,
  IPersonFeedStore,
  PERSON_FEED,
  PERSON_FEED_STORE,
  TicketTrail,
} from '@application/project-manager/person-feed.interface';
import {
  FeedEvent,
  feedEvents,
  formatFeed,
  renderReturns,
  verdictsOf,
} from '@application/project-manager/qa-returns';

// The first run reads this far back, to learn the returns already made
const BACKFILL_DAYS = 30;
// Tracker calls per run for the tickets themselves (their ticket costs two,
// someone else's one). Plane allows 60 requests a minute per key.
const READ_BUDGET = 40;
// Someone else's ticket is opened only for a recent change
const OTHERS_WINDOW_MS = 48 * 3_600_000;
// After a long silence (crons off) old events are history, not news
const NEWS_WINDOW_MS = 3 * 86_400_000;
const RETURNS_WINDOW_DAYS = 30;
// Catching up (the first run, or after a pause): the cron reads again after
// the tracker's minute has passed, while its own time allows
const CRON_ROUNDS = 3;
const ROUND_PAUSE_MS = 61_000;
const CRON_BUDGET_MS = 230_000;
const DAY = 86_400_000;

// The button under a notification with a return: runs the /fails analysis
export const FAILS_BUTTON = { text: '🔎 Разобрать возвраты', data: 'qf' };

export interface FeedBatch {
  // Not personal mode, or no tracker that can be read ticket by ticket
  off: boolean;
  // New for the person and not yet told (claimed by this batch)
  events: FeedEvent[];
  // Tickets read by this run
  read: number;
  // More changed tickets are waiting for the next run
  more: boolean;
  error?: string;
  // The events reached the person: remember where the read stopped
  commit(): Promise<void>;
  // They did not: the next run reads and tells them again
  release(): Promise<void>;
}

const OFF: FeedBatch = {
  off: true,
  events: [],
  read: 0,
  more: false,
  commit: async () => undefined,
  release: async () => undefined,
};

// Personal mode: tells the person when someone wrote to them or QA sent
// their ticket back, and keeps the log of QA verdicts the brief and /fails
// analyse. Read from the tracker ticket by ticket, each event told once.
// No model call.
@Injectable()
export class WatchPersonFeedUseCase {
  private readonly logger = new Logger(WatchPersonFeedUseCase.name);

  constructor(
    @Inject(PM_CONFIG) private readonly config: IPmConfig,
    @Inject(PERSON_FEED) private readonly feed: IPersonFeed,
    @Inject(PERSON_FEED_STORE) private readonly store: IPersonFeedStore,
    @Inject(PM_ALERT_LOG) private readonly alerts: IAlertLog,
    @Inject(TELEGRAM_GATEWAY) private readonly telegram: ITelegramGateway,
    @Optional() private readonly runtime?: PmRuntimeConfig,
  ) {}

  // Replaced in tests: a real pause is a minute long
  pause = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

  private async focus(): Promise<string | null> {
    const live = await this.runtime?.current().catch(() => undefined);
    return (live ?? this.config).focusPerson?.trim() || null;
  }

  // Reads what changed and claims the new events. Nothing is sent here:
  // the caller sends (the feed cron as its own message, the morning brief
  // inside the brief) and then commits or releases. `rounds` > 1 lets a
  // run that is behind read more than one budget's worth, a minute apart.
  async collect(now = new Date(), dry = false, rounds = 1): Promise<FeedBatch> {
    const person = await this.focus();
    const ownerId = this.config.ownerId;
    if (!person || !ownerId || !this.feed.isConfigured()) return OFF;
    const saved = await this.store.state(person);
    const state: FeedState = saved ?? {
      person,
      cursor: new Date(now.getTime() - BACKFILL_DAYS * DAY),
      notifyFrom: now,
    };
    const othersSince = new Date(
      Math.max(state.notifyFrom.getTime(), now.getTime() - OTHERS_WINDOW_MS),
    );
    const started = Date.now();
    const read = { trails: [] as TicketTrail[], cursor: '', more: false };
    let from = state.cursor;
    for (let round = 1; ; round += 1) {
      const part = await this.feed.read(person, from, {
        budget: READ_BUDGET,
        othersSince,
      });
      read.trails.push(...part.trails);
      read.cursor = part.cursor;
      read.more = part.more;
      const next = Date.parse(part.cursor);
      if (
        !part.more ||
        round >= rounds ||
        // No progress: the same read again would spend the budget for nothing
        !(next > from.getTime()) ||
        Date.now() - started + ROUND_PAUSE_MS > CRON_BUDGET_MS
      )
        break;
      from = new Date(next);
      await this.pause(ROUND_PAUSE_MS);
    }
    const theirs = read.trails.filter((t) => t.assigned);
    if (!dry)
      await this.store.saveVerdicts(
        person,
        theirs.map((t) => t.key),
        theirs.flatMap(verdictsOf),
      );
    const newsFrom = new Date(
      Math.max(state.notifyFrom.getTime(), now.getTime() - NEWS_WINDOW_MS),
    );
    const found = feedEvents(read.trails, newsFrom);
    const next = new Date(Date.parse(read.cursor) || state.cursor.getTime());
    if (dry)
      return {
        off: false,
        events: found,
        read: read.trails.length,
        more: read.more,
        commit: async () => undefined,
        release: async () => undefined,
      };
    const events: FeedEvent[] = [];
    for (const event of found)
      if (await this.alerts.claim(ownerId, `feed:${event.id}`, now))
        events.push(event);
    return {
      off: false,
      events,
      read: read.trails.length,
      more: read.more,
      commit: () =>
        this.store.saveState({
          person,
          cursor: next,
          notifyFrom: state.notifyFrom,
        }),
      release: () =>
        this.alerts.release(
          ownerId,
          events.map((e) => `feed:${e.id}`),
        ),
    };
  }

  // The feed cron: one message for everything new, or none
  async execute(
    now = new Date(),
    dry = false,
  ): Promise<{
    off: boolean;
    dry: boolean;
    read: number;
    more: boolean;
    sent: number;
    events: Array<Pick<FeedEvent, 'kind' | 'key' | 'at' | 'by'>>;
    error?: string;
  }> {
    const ownerId = this.config.ownerId;
    let batch: FeedBatch;
    try {
      batch = await this.collect(now, dry, CRON_ROUNDS);
    } catch (error) {
      // A tracker that cannot be read is a failed run, visible in the cron
      // log; the owner is not messaged about it every hour
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`person feed: ${message}`);
      return {
        off: false,
        dry,
        read: 0,
        more: false,
        sent: 0,
        events: [],
        error: message,
      };
    }
    const summary = {
      off: batch.off,
      dry,
      read: batch.read,
      more: batch.more,
      events: batch.events.map(({ kind, key, at, by }) => ({
        kind,
        key,
        at,
        by,
      })),
    };
    if (batch.off || dry || !ownerId) return { ...summary, sent: 0 };
    if (!batch.events.length) {
      await batch.commit();
      return { ...summary, sent: 0 };
    }
    try {
      const text = formatFeed(batch.events);
      if (batch.events.some((e) => e.kind === 'fail'))
        await this.telegram.sendMessage(ownerId, text, [[FAILS_BUTTON]]);
      else await this.telegram.sendMessage(ownerId, text);
    } catch (error) {
      this.logger.error(`person feed not sent: ${error}`);
      await batch.release().catch(() => undefined);
      return { ...summary, sent: 0, error: 'the message was not sent' };
    }
    await batch.commit();
    return { ...summary, sent: batch.events.length };
  }

  // The QA returns block for the brief and /fails; null when there is
  // nothing to analyse (or outside personal mode)
  async returnsBlock(now = new Date()): Promise<string | null> {
    const person = await this.focus();
    if (!person) return null;
    // A return still waiting for a fix stays visible past the window
    const verdicts = await this.store.verdictsSince(
      person,
      new Date(now.getTime() - 3 * RETURNS_WINDOW_DAYS * DAY),
    );
    return renderReturns(person, verdicts, now, RETURNS_WINDOW_DAYS);
  }

  // Whether /fails can work here at all
  async available(): Promise<boolean> {
    return Boolean((await this.focus()) && this.feed.isConfigured());
  }
}
