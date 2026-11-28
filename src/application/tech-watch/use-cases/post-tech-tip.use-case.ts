import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  FeedItem,
  ITechFeedReader,
  TECH_FEED_READER,
} from '@application/tech-watch/tech-feed.interface';
import {
  ITechAdvisor,
  TECH_ADVISOR,
  TipDraft,
} from '@application/tech-watch/tech-advisor.interface';
import {
  ITechWatchStore,
  TECH_WATCH_STORE,
} from '@application/tech-watch/tech-watch-store.interface';
import {
  ITechWatchConfig,
  TECH_WATCH_CONFIG,
} from '@application/tech-watch/tech-watch.config.interface';
import {
  capPerSource,
  forPrompt,
  isNothing,
  itemKey,
  PAST_TIPS,
  pickFresh,
  tipMessage,
  tipTitle,
} from '@application/tech-watch/tech-tip';
import {
  ITelegramGateway,
  TELEGRAM_GATEWAY,
} from '@application/telegram/telegram.gateway.interface';
import { untilText, usageLimitOf } from '@application/shared/ai-usage-limit';

export type TechTipOutcome =
  // Switched off or not configured
  | 'off'
  // Another run holds the lock
  | 'busy'
  | 'no-new-items'
  // The model found nothing worth an advice
  | 'nothing'
  // The model declined or ran out of tokens
  | 'no-answer'
  // The Anthropic spend limit is used up
  | 'limit'
  | 'dry'
  | 'send-failed'
  | 'sent';

export interface TechTipResult {
  off: boolean;
  dry: boolean;
  outcome: TechTipOutcome;
  // Per feed: entries read, and how many of them are recent and not yet used
  feeds: { source: string; items: number; fresh: number; error?: string }[];
  // Items the model was shown
  shown: number;
  searches?: number;
  // What was sent, or with dry what would be
  message?: string;
  detail?: string;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
// A run that died (the function was cut) frees the lock after this long;
// longer than a run can last
const LOCK_STALE_MS = 10 * 60_000;

// Vercel Cron, twice a week: read the feeds, let the model pick one thing
// worth the reader's half hour, send it as one Telegram message.
@Injectable()
export class PostTechTipUseCase {
  private readonly logger = new Logger(PostTechTipUseCase.name);

  constructor(
    @Inject(TECH_FEED_READER) private readonly reader: ITechFeedReader,
    @Inject(TECH_ADVISOR) private readonly advisor: ITechAdvisor,
    @Inject(TECH_WATCH_STORE) private readonly store: ITechWatchStore,
    @Inject(TELEGRAM_GATEWAY) private readonly telegram: ITelegramGateway,
    @Inject(TECH_WATCH_CONFIG) private readonly config: ITechWatchConfig,
  ) {}

  async execute(now: Date, dry = false): Promise<TechTipResult> {
    const { enabled, chatId, feeds } = this.config;
    const result: TechTipResult = {
      off: !enabled || !chatId || !feeds.length,
      dry,
      outcome: 'off',
      feeds: [],
      shown: 0,
    };
    if (result.off) return result;
    // A dry run records nothing, the lock included
    if (dry) return this.run(now, result);

    if (!(await this.store.claimRun(now, LOCK_STALE_MS))) {
      result.outcome = 'busy';
      return result;
    }
    try {
      return await this.run(now, result);
    } finally {
      await this.store
        .releaseRun()
        .catch((e) => this.logger.error(`tech tip lock release: ${e}`));
    }
  }

  private async run(now: Date, result: TechTipResult): Promise<TechTipResult> {
    const shown = await this.newItems(now, result);
    result.shown = shown.length;
    if (!shown.length) return this.done(result, 'no-new-items');

    const pastTips = await this.store.recentTips(PAST_TIPS);
    let draft: TipDraft;
    try {
      draft = await this.advisor.advise({
        model: this.config.model,
        now,
        items: shown,
        profile: this.config.profile,
        pastTips,
      });
    } catch (error) {
      const limit = usageLimitOf(error);
      // Any other failure is a real one: let the cron show as failed
      if (!limit) throw error;
      const until = untilText(limit);
      return this.done(result, 'limit', until ? `until ${until}` : undefined);
    }
    result.searches = draft.searches;
    if (draft.problem) return this.done(result, 'no-answer', draft.problem);
    if (!draft.text.trim() || isNothing(draft.text)) {
      return this.done(result, 'nothing');
    }

    const message = tipMessage(draft.text);
    result.message = message;
    if (result.dry) return this.done(result, 'dry');

    try {
      await this.telegram.sendMessage(this.config.chatId, message, undefined, {
        links: false,
      });
    } catch (error) {
      // Nothing recorded, so the next run offers the same items again. The
      // reason stays in the log: a transport error may quote the bot's URL
      this.logger.error(`tech tip not sent: ${error}`);
      return this.done(result, 'send-failed');
    }

    // The tip is out: a store failure here costs a possible repeat, not the tip
    const recorded = await Promise.allSettled([
      this.store.markSeen(shown.map(itemKey), now),
      this.store.saveTip({ title: tipTitle(draft.text), sentAt: now }),
    ]);
    const failed = recorded
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => errorText(r.reason));
    if (failed.length) this.logger.error(`tech tip not recorded: ${failed}`);
    return this.done(
      result,
      'sent',
      failed.length ? `not recorded: ${failed.join('; ')}` : undefined,
    );
  }

  // Recent items no earlier tip was chosen from, capped per feed. A feed
  // that cannot be read is named in the result and the rest go on.
  private async newItems(
    now: Date,
    result: TechTipResult,
  ): Promise<FeedItem[]> {
    const read = await Promise.all(
      this.config.feeds.map(async (feed) => {
        try {
          return { feed, items: await this.reader.read(feed) };
        } catch (error) {
          return { feed, items: [] as FeedItem[], error: errorText(error) };
        }
      }),
    );
    const fresh = pickFresh(
      read.flatMap((r) => r.items),
      now,
    );
    const unseen = new Set(await this.store.unseen(fresh.map(itemKey)));
    const candidates = fresh.filter((item) => unseen.has(itemKey(item)));
    result.feeds = read.map(({ feed, items, error }) => ({
      source: feed.name,
      items: items.length,
      fresh: candidates.filter((item) => item.source === feed.name).length,
      ...(error ? { error } : {}),
    }));
    return capPerSource(candidates).map(forPrompt);
  }

  private done(
    result: TechTipResult,
    outcome: TechTipResult['outcome'],
    detail?: string,
  ): TechTipResult {
    result.outcome = outcome;
    if (detail) result.detail = detail;
    this.logger.log(
      `tech tip: ${outcome}${detail ? ` (${detail})` : ''}, shown ${
        result.shown
      }`,
    );
    return result;
  }
}
