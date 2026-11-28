import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  IProjectSnapshotRepository,
  PROJECT_SNAPSHOT_REPOSITORY,
} from '@domain/project-status/project-snapshot.repository.interface';
import {
  IPmConfig,
  PM_CONFIG,
} from '@application/project-manager/pm.config.interface';
import {
  IProjectManagerAiService,
  PM_AI_SERVICE,
  PM_UNAVAILABLE_REPLY,
} from '@application/project-manager/project-manager-ai.interface';
import {
  ITelegramGateway,
  TELEGRAM_GATEWAY,
} from '@application/telegram/telegram.gateway.interface';
import {
  IPmChatRegistry,
  PM_CHAT_REGISTRY,
} from '@application/project-manager/pm-chat-registry.interface';
import {
  IKnowledgeStore,
  PM_KNOWLEDGE,
} from '@application/project-manager/knowledge.interface';
import { loadKnowledge } from '@application/project-manager/knowledge-loader';
import { RefreshProjectSnapshotUseCase } from '@application/project-manager/use-cases/refresh-project-snapshot.use-case';
import { todayLine } from '@application/project-manager/release-clock';
import { PmRuntimeConfig } from '@application/project-manager/pm-runtime-config';
import { ProjectSnapshot } from '@domain/project-status/project-snapshot.entity';
import {
  buildRoster,
  rosterBlock,
  tagPeople,
} from '@application/project-manager/team-roster';
import { personalView } from '@application/project-manager/person-scope';
import {
  IProposalStore,
  PM_PROPOSALS,
  proposalsButtons,
  proposalsText,
  QUIET_WINDOW_DAYS,
  quietFingerprints,
  renderProposalFeedback,
  takeProposals,
} from '@application/project-manager/proposals.interface';
import {
  IAlertLog,
  PM_ALERT_LOG,
} from '@application/project-manager/alert-log.interface';
import {
  usageLimitNotice,
  usageLimitOf,
} from '@application/shared/ai-usage-limit';
import {
  FeedBatch,
  WatchPersonFeedUseCase,
} from '@application/project-manager/use-cases/watch-person-feed.use-case';
import { renderFeedForPrompt } from '@application/project-manager/qa-returns';

export const DIGEST_REQUEST =
  'Write the daily status digest for the team chat, following the digest ' +
  'format in your instructions.';

// Personal mode: one person's morning, and up to three ways to unblock it
export const personalDigestRequest = (name: string): string =>
  `Write the morning brief for ${name} alone, in a private chat, instead of ` +
  'the team digest. Only their work: leave out everything that does not ' +
  'touch it. Short sections:\n' +
  '1. Today: their tickets in the order to do them, each with why (release, ' +
  'someone waiting, overdue).\n' +
  '2. Blocked: for each blocked or waiting ticket, what stops it (backend, ' +
  'design, a client answer, review, QA, a build, unclear requirements), the ' +
  'evidence (status and since when, link, PR) and who can unblock it.\n' +
  '3. Waiting on them: people, reviews and questions waiting for their ' +
  'answer. When a <new_for_you> block is given, start this section with ' +
  'who wrote to them or returned a ticket since the last message, one line ' +
  'each, and what they should answer.\n' +
  '4. Returned by QA — only when a <qa_returns> block is given and ' +
  'something in it still waits for a fix: per ticket, what exactly failed ' +
  "in QA's words, the likely cause in a few words (a case or platform not " +
  'checked, the requirement read differently, a backend or design ' +
  'dependency, a regression, test data) and the fix to make first. If one ' +
  'cause repeats across the returns in the block, say so in one line with ' +
  'the share. Put this section first when a return arrived since ' +
  'yesterday.\n' +
  '5. One line on the release or the team, only if it changes their day.\n' +
  'The whole brief is ONE Telegram message: at most about 2500 characters, ' +
  'no repeats between sections, an empty section is left out. ' +
  'No @-mentions. Then, as the very last thing, a fenced ```proposals block ' +
  'with a JSON array of up to 3 proposals that would unblock them faster, ' +
  'most valuable first: {"keys":["KEY-1"],"kind":"backend|design|client|' +
  'review|qa|build|requirements|other","blocker":"what is in the way, one ' +
  'sentence","step":"the concrete step they can take today","ask":"who to ' +
  'ask, or null","draft":"a short ready-to-send message to that person, or ' +
  'null"}. Propose only what the data supports; an empty array is fine. ' +
  'Never propose what <past_proposals> says not to, and lean towards the ' +
  'kind of steps they took.';

@Injectable()
export class PostDailyDigestUseCase {
  private readonly logger = new Logger(PostDailyDigestUseCase.name);

  constructor(
    private readonly refresh: RefreshProjectSnapshotUseCase,
    @Inject(PM_AI_SERVICE) private readonly ai: IProjectManagerAiService,
    @Inject(TELEGRAM_GATEWAY) private readonly telegram: ITelegramGateway,
    @Inject(PM_CONFIG) private readonly config: IPmConfig,
    @Inject(PM_CHAT_REGISTRY) private readonly chats: IPmChatRegistry,
    @Inject(PM_KNOWLEDGE) private readonly knowledge: IKnowledgeStore,
    // Remembers each digest so the next one can say what changed since
    @Optional()
    @Inject(PROJECT_SNAPSHOT_REPOSITORY)
    private readonly snapshots?: IProjectSnapshotRepository,
    // Roles and Telegram usernames from the Сотрудники page
    @Optional() private readonly runtime?: PmRuntimeConfig,
    // Personal mode: proposals and their ratings
    @Optional()
    @Inject(PM_PROPOSALS)
    private readonly proposals?: IProposalStore,
    // Says once per limit period that the API spend limit is used up
    @Optional()
    @Inject(PM_ALERT_LOG)
    private readonly alerts?: IAlertLog,
    // Personal mode: what is new on the person's tickets and what QA
    // returned, so the morning stays one message instead of several
    @Optional() private readonly personFeed?: WatchPersonFeedUseCase,
  ) {}

  // A used-up spend limit fails every call until its date: the owner hears
  // it once (not every weekday) and the cron ends cleanly. Anything else
  // still fails the run.
  private async digestOrLimit(
    request: Parameters<IProjectManagerAiService['digest']>[0],
    now: Date,
  ): Promise<string | null> {
    try {
      return await this.ai.digest(request);
    } catch (error) {
      const limit = usageLimitOf(error);
      if (!limit) throw error;
      this.logger.warn('Anthropic spend limit reached; no digest');
      const ownerId = this.config.ownerId;
      // Nobody to tell: keep the failed run visible
      if (!ownerId) throw error;
      // Without a date, once per UTC day rather than once for a month
      const key = `ai-limit:${
        limit.until?.toISOString().slice(0, 10) ??
        `unknown:${now.toISOString().slice(0, 10)}`
      }`;
      const fresh = this.alerts
        ? await this.alerts.claim(ownerId, key, now).catch(() => true)
        : true;
      if (!fresh) return null;
      try {
        await this.telegram.sendMessage(ownerId, usageLimitNotice(limit));
      } catch (sendError) {
        this.logger.error(`limit notice: ${sendError}`);
        await this.alerts?.release(ownerId, [key]).catch(() => undefined);
      }
      return null;
    }
  }

  // Always rebuilds the snapshot first: the digest is the morning's source
  // of truth, and its prompt warms the cache for the questions that follow.
  async execute(now = new Date()): Promise<{ posted: boolean }> {
    // Refresh + digest share one function run; keep them inside its limit
    const deadline = Date.now() + 250_000;
    const snapshot = await this.refresh.execute(now);
    const live = await this.runtime?.current().catch(() => null);
    const focus = live?.focusPerson?.trim() || null;
    if (focus)
      return this.personal(snapshot, focus, live ?? null, now, deadline);
    const targets = new Set(await this.chats.digestChats().catch(() => []));
    if (this.config.digestChatId !== null)
      targets.add(this.config.digestChatId);
    if (!targets.size) {
      this.logger.log('No digest chat configured; snapshot refreshed only');
      return { posted: false };
    }
    const previous = await this.snapshots
      ?.findLastDigest(snapshot.createdAt)
      .catch(() => null);
    const knowledge = await loadKnowledge(
      this.knowledge,
      this.config.knowledgeInlineChars,
    );
    const roster = buildRoster(
      live?.telegramUsernames ?? this.config.telegramUsernames,
      live?.teamRoles ?? this.config.teamRoles,
    );
    const team = rosterBlock(roster);
    const written = await this.digestOrLimit(
      {
        history: previous
          ? [
              {
                userText: `(${previous.createdAt
                  .toISOString()
                  .slice(0, 10)}) ${DIGEST_REQUEST}`,
                botResponse: previous.text,
              },
            ]
          : [],
        brief: knowledge.brief ?? this.config.projectBrief,
        knowledge: knowledge.text,
        snapshot: snapshot.render(),
        question: `${todayLine(
          now,
          this.config.releaseDate,
        )}\n\n${DIGEST_REQUEST}${team ? `\n\n${team}` : ''}`,
        deadline,
      },
      now,
    );
    if (written === null) return { posted: false };
    // Only the people on the roster are @-mentioned, never a guessed handle
    const text =
      written === PM_UNAVAILABLE_REPLY ? written : tagPeople(written, roster);
    let delivered = 0;
    for (const chatId of targets) {
      // One unreachable chat (bot removed) must not stop the others
      try {
        await this.telegram.sendMessage(chatId, text);
        delivered += 1;
      } catch (error) {
        this.logger.error(`digest to ${chatId}: ${error}`);
      }
    }
    // Tomorrow's digest builds on this one: keep it only if it is a real
    // digest that someone actually received
    if (delivered && text !== PM_UNAVAILABLE_REPLY) {
      await this.snapshots
        ?.saveDigest(snapshot.id, text)
        .catch((error) => this.logger.error(`digest not saved: ${error}`));
    }
    return { posted: true };
  }

  // Personal mode: only the owner's private chat, only that person's work.
  // A group the bot was removed from never costs a model call again.
  private async personal(
    snapshot: ProjectSnapshot,
    focus: string,
    live: IPmConfig | null,
    now: Date,
    deadline: number,
  ): Promise<{ posted: boolean }> {
    const ownerId = this.config.ownerId;
    if (!ownerId) {
      this.logger.log('Personal mode without TELEGRAM_OWNER_ID; no digest');
      return { posted: false };
    }
    const [previous, knowledge, recent] = await Promise.all([
      this.snapshots?.findLastDigest(snapshot.createdAt).catch(() => null),
      loadKnowledge(this.knowledge, this.config.knowledgeInlineChars),
      this.proposals
        ?.recent(new Date(now.getTime() - QUIET_WINDOW_DAYS * 86_400_000), 200)
        .catch(() => []) ?? Promise.resolve([]),
    ]);
    const feedback = renderProposalFeedback(recent, now);
    const request = personalDigestRequest(focus);
    // The feed's news goes into the brief instead of a message of its own.
    // A tracker that cannot be read costs the brief these two blocks only.
    let news: FeedBatch | null = null;
    let returns: string | null = null;
    if (this.personFeed) {
      try {
        news = await this.personFeed.collect(now);
        returns = await this.personFeed.returnsBlock(now);
      } catch (error) {
        this.logger.error(`person feed for the brief: ${error}`);
      }
    }
    const extra = [
      feedback,
      news?.events.length ? renderFeedForPrompt(news.events) : '',
      returns ?? '',
    ].filter(Boolean);
    // Whatever happens below, the news is either told or given back
    const settleNews = async (told: boolean) => {
      if (!news) return;
      await (told ? news.commit() : news.release()).catch((error) =>
        this.logger.error(
          `person feed ${told ? 'commit' : 'release'}: ${error}`,
        ),
      );
    };
    const written = await this.digestOrLimit(
      {
        history: previous
          ? [
              {
                userText: `(${previous.createdAt
                  .toISOString()
                  .slice(0, 10)}) ${request}`,
                botResponse: previous.text,
              },
            ]
          : [],
        brief: knowledge.brief ?? this.config.projectBrief,
        knowledge: knowledge.text,
        snapshot: snapshot.render(
          personalView(snapshot, {
            name: focus,
            githubLogin: live?.githubLogins?.[focus] ?? null,
          }),
        ),
        question: `${todayLine(now, this.config.releaseDate)}\n\n${request}${
          extra.length ? `\n\n${extra.join('\n\n')}` : ''
        }`,
        deadline,
      },
      now,
    ).catch(async (error) => {
      await settleNews(false);
      throw error;
    });
    if (written === null) {
      await settleNews(false);
      return { posted: false };
    }
    if (written === PM_UNAVAILABLE_REPLY) {
      await settleNews(false);
      await this.telegram.sendMessage(ownerId, written).catch(() => undefined);
      return { posted: false };
    }
    const { text, proposals } = takeProposals(
      written,
      quietFingerprints(recent, now),
    );
    try {
      await this.telegram.sendMessage(ownerId, text);
    } catch (error) {
      this.logger.error(`personal digest: ${error}`);
      await settleNews(false);
      return { posted: false };
    }
    await settleNews(true);
    await this.snapshots
      ?.saveDigest(snapshot.id, text)
      .catch((error) => this.logger.error(`digest not saved: ${error}`));
    const saved =
      (await this.proposals?.add(proposals, now).catch((error) => {
        this.logger.error(`proposals not saved: ${error}`);
        return [];
      })) ?? [];
    // One message for all of them (they used to be a message each): the
    // morning is the brief plus, at most, this
    if (saved.length)
      await this.telegram
        .sendWithButtons(ownerId, proposalsText(saved), proposalsButtons(saved))
        .catch((error) => this.logger.error(`proposals: ${error}`));
    return { posted: true };
  }
}
