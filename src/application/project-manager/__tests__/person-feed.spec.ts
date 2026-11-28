import { WatchPersonFeedUseCase } from '@application/project-manager/use-cases/watch-person-feed.use-case';
import {
  FeedRead,
  FeedState,
  TicketTrail,
} from '@application/project-manager/person-feed.interface';
import { QaVerdict } from '@application/project-manager/qa-returns';

const now = new Date('2026-11-27T10:30:00Z');
const config = { ownerId: 5, focusPerson: null } as any;

const failedTrail = (): TicketTrail => ({
  key: 'ABC-1',
  title: 'Filter keeps a stale pick',
  status: 'QA Failed',
  assigned: true,
  created: false,
  updated: '2026-11-27T10:03:26Z',
  moves: [
    {
      id: 'm1',
      at: '2026-11-27T09:00:00Z',
      by: 'Max Brenner',
      byPerson: true,
      from: 'DEV',
      to: 'READY FOR QA',
      fromStage: 'dev',
      toStage: 'qa',
    },
    {
      id: 'm2',
      at: '2026-11-27T10:03:26Z',
      by: 'Quinn Tester',
      byPerson: false,
      from: 'READY FOR QA',
      to: 'QA Failed',
      fromStage: 'qa',
      toStage: 'dev',
    },
  ],
  comments: [
    {
      id: 'c1',
      at: '2026-11-27T10:03:00Z',
      by: 'Quinn Tester',
      byPerson: false,
      text: '❌ Still broken on Android',
      mentionsPerson: false,
    },
    {
      id: 'c2',
      at: '2026-11-27T10:20:00Z',
      by: 'Lena Ward',
      byPerson: false,
      text: 'Can you look today?',
      mentionsPerson: true,
    },
  ],
});

const setup = (
  over: {
    focus?: string | null;
    state?: FeedState | null;
    trails?: TicketTrail[];
    configured?: boolean;
  } = {},
) => {
  const feed = {
    isConfigured: jest.fn(() => over.configured ?? true),
    read: jest.fn<Promise<FeedRead>, [string, Date, object]>(async () => ({
      trails: over.trails ?? [failedTrail()],
      cursor: '2026-11-27T10:20:00.000Z',
      more: false,
    })),
  };
  const claimed = new Set<string>();
  const alerts = {
    claim: jest.fn(async (_chat: number, key: string) => {
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    }),
    release: jest.fn(async (_chat: number, keys: string[]) => {
      keys.forEach((k) => claimed.delete(k));
    }),
    releaseStale: jest.fn(),
  };
  let verdicts: QaVerdict[] = [];
  const store = {
    state: jest.fn(async () =>
      over.state === undefined
        ? {
            person: 'Max Brenner',
            cursor: new Date('2026-11-27T09:30:00Z'),
            notifyFrom: new Date('2026-11-20T00:00:00Z'),
          }
        : over.state,
    ),
    saveState: jest.fn(),
    saveVerdicts: jest.fn(async (_p: string, _k: string[], v: QaVerdict[]) => {
      verdicts = v;
    }),
    verdictsSince: jest.fn(async () => verdicts),
  };
  const telegram = { sendMessage: jest.fn() } as any;
  const runtime = {
    current: jest.fn().mockResolvedValue({
      ...config,
      focusPerson: over.focus === undefined ? 'Max Brenner' : over.focus,
    }),
  };
  const useCase = new WatchPersonFeedUseCase(
    config,
    feed,
    store,
    alerts,
    telegram,
    runtime as any,
  );
  return { useCase, feed, alerts, store, telegram };
};

describe('person feed (someone wrote to you / QA returned a ticket)', () => {
  it('is off outside personal mode and without a readable tracker', async () => {
    const team = setup({ focus: null });
    await expect(team.useCase.execute(now)).resolves.toMatchObject({
      off: true,
      sent: 0,
    });
    expect(team.feed.read).not.toHaveBeenCalled();
    const jira = setup({ configured: false });
    await expect(jira.useCase.execute(now)).resolves.toMatchObject({
      off: true,
    });
    expect(jira.telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('sends one message for a return and a mention, with the analysis button', async () => {
    const { useCase, telegram, store, feed } = setup();
    const result = await useCase.execute(now);
    expect(result).toMatchObject({ off: false, sent: 2, read: 1 });
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    const [chat, text, buttons] = telegram.sendMessage.mock.calls[0];
    expect(chat).toBe(5);
    expect(text).toContain('❌ ABC-1 — QA вернул · Quinn Tester');
    expect(text).toContain('Still broken on Android');
    expect(text).toContain('📣 ABC-1 — Lena Ward упомянул вас');
    expect(buttons).toEqual([[{ text: '🔎 Разобрать возвраты', data: 'qf' }]]);
    // The read continues from the stored cursor and moves it after sending
    expect(feed.read.mock.calls[0][1]).toEqual(
      new Date('2026-11-27T09:30:00Z'),
    );
    expect(store.saveState).toHaveBeenCalledWith(
      expect.objectContaining({
        person: 'Max Brenner',
        cursor: new Date('2026-11-27T10:20:00.000Z'),
      }),
    );
    expect(store.saveVerdicts).toHaveBeenCalledWith(
      'Max Brenner',
      ['ABC-1'],
      [expect.objectContaining({ result: 'failed', key: 'ABC-1' })],
    );
  });

  it('tells each event once across runs', async () => {
    const { useCase, telegram } = setup();
    await useCase.execute(now);
    const again = await useCase.execute(now);
    expect(again.sent).toBe(0);
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('the first run learns a month of history and announces none of it', async () => {
    const { useCase, telegram, feed, store } = setup({ state: null });
    const result = await useCase.execute(now);
    expect(result.sent).toBe(0);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(feed.read.mock.calls[0][1]).toEqual(
      new Date(now.getTime() - 30 * 86_400_000),
    );
    // …but the returns are logged, so /fails has them from day one
    expect(store.saveVerdicts.mock.calls[0][2]).toHaveLength(1);
    expect(store.saveState).toHaveBeenCalledWith(
      expect.objectContaining({ notifyFrom: now }),
    );
  });

  it('gives the events back when the message did not go out', async () => {
    const { useCase, telegram, alerts, store } = setup();
    telegram.sendMessage.mockRejectedValueOnce(new Error('flood'));
    const result = await useCase.execute(now);
    expect(result).toMatchObject({
      sent: 0,
      error: 'the message was not sent',
    });
    expect(alerts.release).toHaveBeenCalledWith(5, [
      'feed:fail:m2',
      'feed:c:c2',
    ]);
    // The cursor stays: the next run reads the same tickets and tells them
    expect(store.saveState).not.toHaveBeenCalled();
    telegram.sendMessage.mockResolvedValueOnce(undefined);
    await expect(useCase.execute(now)).resolves.toMatchObject({ sent: 2 });
  });

  it('a dry run lists the events and records nothing', async () => {
    const { useCase, telegram, alerts, store } = setup();
    const result = await useCase.execute(now, true);
    expect(result).toMatchObject({ dry: true, sent: 0 });
    expect(result.events.map((e) => e.kind)).toEqual(['fail', 'mention']);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(alerts.claim).not.toHaveBeenCalled();
    expect(store.saveVerdicts).not.toHaveBeenCalled();
    expect(store.saveState).not.toHaveBeenCalled();
  });

  it('reports a tracker that cannot be read without messaging the owner', async () => {
    const { useCase, feed, telegram } = setup();
    feed.read.mockRejectedValueOnce(
      new Error('plane.example MCP did not connect'),
    );
    await expect(useCase.execute(now)).resolves.toMatchObject({
      sent: 0,
      error: 'plane.example MCP did not connect',
    });
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('a comment alone goes without the analysis button', async () => {
    const trail = failedTrail();
    trail.moves = [];
    trail.comments = [trail.comments[1]];
    const { useCase, telegram } = setup({ trails: [trail] });
    await useCase.execute(now);
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      5,
      expect.stringContaining('🔔 Вам написали'),
    );
  });

  it('leaves old news out after a long silence', async () => {
    const { useCase, telegram } = setup();
    const result = await useCase.execute(new Date('2026-12-05T10:00:00Z'));
    expect(result.sent).toBe(0);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('collect + commit lets the morning brief carry the news instead', async () => {
    const { useCase, telegram, store } = setup();
    const batch = await useCase.collect(now);
    expect(batch.events).toHaveLength(2);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(store.saveState).not.toHaveBeenCalled();
    await batch.commit();
    expect(store.saveState).toHaveBeenCalledTimes(1);
    // Already told by the brief: the feed cron stays quiet
    await expect(useCase.execute(now)).resolves.toMatchObject({ sent: 0 });
  });

  it('catches up in a few reads a minute apart, the brief in one', async () => {
    const { useCase, feed, store, telegram } = setup({ state: null });
    const pauses: number[] = [];
    useCase.pause = async (ms) => {
      pauses.push(ms);
    };
    const page = (cursor: string, more: boolean) => ({
      trails: [],
      cursor,
      more,
    });
    feed.read
      .mockResolvedValueOnce(page('2026-11-01T00:00:00.000Z', true))
      .mockResolvedValueOnce(page('2026-11-10T00:00:00.000Z', true))
      .mockResolvedValueOnce(page('2026-11-20T00:00:00.000Z', true));
    await expect(useCase.execute(now)).resolves.toMatchObject({ more: true });
    expect(feed.read).toHaveBeenCalledTimes(3);
    expect(feed.read.mock.calls[1][1]).toEqual(
      new Date('2026-11-01T00:00:00.000Z'),
    );
    expect(pauses).toEqual([61_000, 61_000]);
    expect(store.saveState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: new Date('2026-11-20T00:00:00.000Z') }),
    );
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    // The morning brief shares its run with a model call: one read only
    feed.read.mockClear();
    feed.read.mockResolvedValueOnce(page('2026-11-21T00:00:00.000Z', true));
    await useCase.collect(now);
    expect(feed.read).toHaveBeenCalledTimes(1);
  });

  it('renders the returns block for the brief and /fails', async () => {
    const { useCase } = setup();
    await useCase.execute(now);
    const block = await useCase.returnsBlock(now);
    expect(block).toContain('<qa_returns person="Max Brenner"');
    expect(block).toContain('ABC-1');
    await expect(useCase.available()).resolves.toBe(true);
    const team = setup({ focus: null });
    await expect(team.useCase.returnsBlock(now)).resolves.toBeNull();
    await expect(team.useCase.available()).resolves.toBe(false);
  });
});
