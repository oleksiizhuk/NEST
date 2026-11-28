import { PostTechTipUseCase } from '@application/tech-watch/use-cases/post-tech-tip.use-case';
import {
  FeedItem,
  FeedSource,
  ITechFeedReader,
} from '@application/tech-watch/tech-feed.interface';
import {
  ITechAdvisor,
  PastTip,
  TipDraft,
  TipRequest,
} from '@application/tech-watch/tech-advisor.interface';
import { ITechWatchStore } from '@application/tech-watch/tech-watch-store.interface';
import { ITechWatchConfig } from '@application/tech-watch/tech-watch.config.interface';
import { ITelegramGateway } from '@application/telegram/telegram.gateway.interface';

const now = new Date('2026-11-27T05:30:00Z');

const item = (source: string, id: string, publishedAt: string): FeedItem => ({
  source,
  id,
  title: `${source} ${id}`,
  url: `https://example.test/${source}/${id}`,
  publishedAt,
  summary: `About ${id}`,
});

const config: ITechWatchConfig = {
  enabled: true,
  chatId: 42,
  feeds: [
    { name: 'blog', url: 'https://example.test/blog.xml' },
    { name: 'releases', url: 'https://example.test/releases.atom' },
  ],
  profile: 'Expo SDK 55',
  model: 'claude-opus-5-5',
};

const TIP =
  'Expo SDK 56: обновитесь\n\nВышел SDK 56: https://example.test/blog/a';

const setup = (
  feeds: Record<string, FeedItem[] | Error>,
  advice: TipDraft | Error = { text: TIP, searches: 1 },
  over: Partial<ITechWatchConfig> = {},
) => {
  const seen = new Set<string>();
  const tips: PastTip[] = [];
  let locked = false;
  const reader: jest.Mocked<ITechFeedReader> = {
    read: jest.fn(async (source: FeedSource) => {
      const found = feeds[source.name] ?? [];
      if (found instanceof Error) throw found;
      return found;
    }),
  };
  const advisor: jest.Mocked<ITechAdvisor> = {
    advise: jest.fn<Promise<TipDraft>, [TipRequest]>(async () => {
      if (advice instanceof Error) throw advice;
      return advice;
    }),
  };
  const store: jest.Mocked<ITechWatchStore> = {
    unseen: jest.fn(async (keys: string[]) =>
      keys.filter((key) => !seen.has(key)),
    ),
    markSeen: jest.fn<Promise<void>, [string[], Date]>(async (keys) => {
      keys.forEach((key) => seen.add(key));
    }),
    recentTips: jest.fn(async (limit: number) =>
      [...tips].reverse().slice(0, limit),
    ),
    saveTip: jest.fn(async (tip: PastTip) => {
      tips.push(tip);
    }),
    claimRun: jest.fn<Promise<boolean>, [Date, number]>(async () => {
      if (locked) return false;
      locked = true;
      return true;
    }),
    releaseRun: jest.fn(async () => {
      locked = false;
    }),
  };
  const telegram = {
    sendMessage: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<ITelegramGateway>;
  const useCase = new PostTechTipUseCase(reader, advisor, store, telegram, {
    ...config,
    ...over,
  });
  return { useCase, reader, advisor, store, telegram, seen, tips };
};

const twoFeeds = {
  blog: [
    item('blog', 'a', '2026-11-25T00:00:00Z'),
    item('blog', 'old', '2026-10-01T00:00:00Z'),
  ],
  releases: [item('releases', 'v2', '2026-11-26T00:00:00Z')],
};

describe('PostTechTipUseCase', () => {
  it('sends one tip and remembers the items and the tip', async () => {
    const { useCase, advisor, telegram, seen, tips, store } = setup(twoFeeds);

    const result = await useCase.execute(now);

    expect(result).toEqual({
      off: false,
      dry: false,
      outcome: 'sent',
      feeds: [
        { source: 'blog', items: 2, fresh: 1 },
        { source: 'releases', items: 1, fresh: 1 },
      ],
      shown: 2,
      searches: 1,
      message: `💡 ${TIP}`,
    });
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      42,
      `💡 ${TIP}`,
      undefined,
      { links: false },
    );
    // Newest first, the stale item never reaches the model
    expect(advisor.advise).toHaveBeenCalledWith({
      model: 'claude-opus-5-5',
      now,
      items: [twoFeeds.releases[0], twoFeeds.blog[0]],
      profile: 'Expo SDK 55',
      pastTips: [],
    });
    expect([...seen]).toEqual(['releases:v2', 'blog:a']);
    expect(tips).toEqual([{ title: 'Expo SDK 56: обновитесь', sentAt: now }]);
    expect(store.releaseRun).toHaveBeenCalledTimes(1);
  });

  it('offers only items no earlier tip was chosen from, with the past tips', async () => {
    const { useCase, advisor, telegram } = setup(twoFeeds);
    await useCase.execute(now);

    const later = new Date('2026-11-30T05:30:00Z');
    const second = await useCase.execute(later);

    // Nothing new: no model call, no message
    expect(second.outcome).toBe('no-new-items');
    expect(second.feeds.map((f) => f.fresh)).toEqual([0, 0]);
    expect(advisor.advise).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);

    twoFeeds.releases.unshift(item('releases', 'v3', '2026-11-29T00:00:00Z'));
    try {
      const third = await useCase.execute(later);

      expect(third.outcome).toBe('sent');
      expect(advisor.advise).toHaveBeenLastCalledWith(
        expect.objectContaining({
          items: [twoFeeds.releases[0]],
          pastTips: [{ title: 'Expo SDK 56: обновитесь', sentAt: now }],
        }),
      );
    } finally {
      twoFeeds.releases.shift();
    }
  });

  it('caps a noisy feed so the others are still shown', async () => {
    const releases = Array.from({ length: 12 }, (_, n) =>
      item(
        'releases',
        `v${n}`,
        `2026-11-${String(26 - n).padStart(2, '0')}T00:00:00Z`,
      ),
    );
    const { useCase, advisor, seen } = setup({
      blog: [item('blog', 'a', '2026-11-14T00:00:00Z')],
      releases,
    });

    const result = await useCase.execute(now);

    expect(result.feeds).toEqual([
      { source: 'blog', items: 1, fresh: 1 },
      { source: 'releases', items: 12, fresh: 12 },
    ]);
    expect(result.shown).toBe(5);
    expect(advisor.advise.mock.calls[0][0].items.map((i) => i.id)).toEqual([
      'v0',
      'v1',
      'v2',
      'v3',
      'a',
    ]);
    // Only what the model was shown is used up; the rest may come next time
    expect(seen.size).toBe(5);
  });

  it('goes on without a feed that fails and names it', async () => {
    const { useCase, telegram } = setup({
      blog: new Error('feed responded 503'),
      releases: twoFeeds.releases,
    });

    const result = await useCase.execute(now);

    expect(result.feeds).toEqual([
      { source: 'blog', items: 0, fresh: 0, error: 'feed responded 503' },
      { source: 'releases', items: 1, fresh: 1 },
    ]);
    expect(result.outcome).toBe('sent');
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('makes no model call when every feed fails', async () => {
    const { useCase, advisor } = setup({
      blog: new Error('timeout'),
      releases: new Error('timeout'),
    });

    const result = await useCase.execute(now);

    expect(result.outcome).toBe('no-new-items');
    expect(result.feeds.every((f) => f.error === 'timeout')).toBe(true);
    expect(advisor.advise).not.toHaveBeenCalled();
  });

  it.each(['NOTHING', '  **NOTHING**\n', ''])(
    'sends and records nothing when the model answers %j',
    async (text) => {
      const { useCase, telegram, store } = setup(twoFeeds, {
        text,
        searches: 2,
      });

      const result = await useCase.execute(now);

      expect(result.outcome).toBe('nothing');
      expect(result.searches).toBe(2);
      expect(result.message).toBeUndefined();
      expect(telegram.sendMessage).not.toHaveBeenCalled();
      expect(store.markSeen).not.toHaveBeenCalled();
      expect(store.saveTip).not.toHaveBeenCalled();
    },
  );

  it('sends nothing when the model declined or was cut off', async () => {
    const { useCase, telegram, store } = setup(twoFeeds, {
      text: '',
      problem: 'refused',
      searches: 0,
    });

    const result = await useCase.execute(now);

    expect(result).toMatchObject({ outcome: 'no-answer', detail: 'refused' });
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(store.markSeen).not.toHaveBeenCalled();
  });

  it('a dry run returns the message without sending, recording or locking', async () => {
    const { useCase, telegram, store, advisor } = setup(twoFeeds);

    const result = await useCase.execute(now, true);

    expect(result).toMatchObject({
      dry: true,
      outcome: 'dry',
      shown: 2,
      message: `💡 ${TIP}`,
    });
    expect(advisor.advise).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(store.markSeen).not.toHaveBeenCalled();
    expect(store.saveTip).not.toHaveBeenCalled();
    expect(store.claimRun).not.toHaveBeenCalled();
    expect(store.releaseRun).not.toHaveBeenCalled();
  });

  it('records nothing when the send fails, so the next run tries again', async () => {
    const { useCase, telegram, store, advisor } = setup(twoFeeds);
    telegram.sendMessage.mockRejectedValueOnce(new Error('429 flood'));

    const failed = await useCase.execute(now);

    expect(failed.outcome).toBe('send-failed');
    // The transport's words stay in the log
    expect(failed.detail).toBeUndefined();
    expect(store.markSeen).not.toHaveBeenCalled();
    expect(store.saveTip).not.toHaveBeenCalled();
    expect(store.releaseRun).toHaveBeenCalledTimes(1);

    const retried = await useCase.execute(now);

    expect(retried.outcome).toBe('sent');
    expect(advisor.advise).toHaveBeenCalledTimes(2);
    expect(advisor.advise.mock.calls[1][0].items).toHaveLength(2);
  });

  it('ends cleanly when the Anthropic spend limit is used up', async () => {
    const limit = new Error(
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC."}}',
    );
    const { useCase, telegram, store } = setup(twoFeeds, limit);

    const result = await useCase.execute(now);

    expect(result).toMatchObject({
      outcome: 'limit',
      detail: 'until 2026-12-01 00:00 UTC',
      shown: 2,
    });
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(store.markSeen).not.toHaveBeenCalled();
    expect(store.releaseRun).toHaveBeenCalledTimes(1);
  });

  it('lets any other model failure through and frees the lock', async () => {
    const { useCase, store, telegram } = setup(
      twoFeeds,
      new Error('500 internal'),
    );

    await expect(useCase.execute(now)).rejects.toThrow('500 internal');
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(store.releaseRun).toHaveBeenCalledTimes(1);
  });

  it('caps the message at 1500 characters', async () => {
    const long = `Заголовок\n\n${'Очень длинный совет. '.repeat(200)}`;
    const { useCase, telegram, tips } = setup(twoFeeds, {
      text: long,
      searches: 0,
    });

    const result = await useCase.execute(now);

    const sent = telegram.sendMessage.mock.calls[0][1];
    expect(sent.length).toBeLessThanOrEqual(1500);
    expect(sent.startsWith('💡 Заголовок\n\nОчень длинный совет.')).toBe(true);
    expect(sent.endsWith('…')).toBe(true);
    expect(result.message).toBe(sent);
    expect(tips[0].title).toBe('Заголовок');
  });

  it('sends the tip as plain text even when the model used markdown', async () => {
    const { useCase, telegram } = setup(twoFeeds, {
      text: '**SDK 56**\n\nСм. [changelog](https://example.test/blog/a)',
      searches: 0,
    });

    await useCase.execute(now);

    expect(telegram.sendMessage.mock.calls[0][1]).toBe(
      '💡 SDK 56\n\nСм. changelog: https://example.test/blog/a',
    );
  });

  it('says so when the tip went out but could not be recorded', async () => {
    const { useCase, store, telegram } = setup(twoFeeds);
    store.markSeen.mockRejectedValueOnce(new Error('mongo down'));

    const result = await useCase.execute(now);

    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: 'sent',
      detail: 'not recorded: mongo down',
    });
    expect(store.saveTip).toHaveBeenCalledTimes(1);
  });

  it('does nothing while another run holds the lock', async () => {
    const { useCase, store, reader, advisor } = setup(twoFeeds);
    store.claimRun.mockResolvedValueOnce(false);

    const result = await useCase.execute(now);

    expect(result.outcome).toBe('busy');
    expect(reader.read).not.toHaveBeenCalled();
    expect(advisor.advise).not.toHaveBeenCalled();
    // Not ours to free
    expect(store.releaseRun).not.toHaveBeenCalled();
  });

  it.each([
    ['switched off', { enabled: false }],
    ['there is no chat', { chatId: 0 }],
    ['there are no feeds', { feeds: [] }],
  ])('is off when %s', async (_why, over) => {
    const { useCase, reader, store } = setup(twoFeeds, undefined, over);

    const result = await useCase.execute(now);

    expect(result).toEqual({
      off: true,
      dry: false,
      outcome: 'off',
      feeds: [],
      shown: 0,
    });
    expect(reader.read).not.toHaveBeenCalled();
    expect(store.claimRun).not.toHaveBeenCalled();
  });
});
