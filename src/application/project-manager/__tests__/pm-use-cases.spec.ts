import { ProjectSnapshot } from '@domain/project-status/project-snapshot.entity';
import { RefreshProjectSnapshotUseCase } from '@application/project-manager/use-cases/refresh-project-snapshot.use-case';
import { AnswerProjectQuestionUseCase } from '@application/project-manager/use-cases/answer-project-question.use-case';
import { PostDailyDigestUseCase } from '@application/project-manager/use-cases/post-daily-digest.use-case';
import { PM_UNAVAILABLE_REPLY } from '@application/project-manager/project-manager-ai.interface';

const now = new Date('2026-09-23T06:00:00Z');
const config = {
  chatIds: [1],
  digestChatId: -100 as number | null,
  releaseDate: '2026-09-30',
  projectBrief: 'Team: A (mobile)',
  maxSnapshotAgeHours: 30,
  actionUserIds: [] as number[],
  team: [] as string[],
  dmUsernames: [] as string[],
};
const source = (
  name: 'issues' | 'docs' | 'code',
  result: string | Error | { text: string; metrics?: Record<string, number> },
  configured = true,
) => ({
  source: name,
  isConfigured: () => configured,
  fetch: jest.fn(() =>
    result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
  ),
});
const repo = () => ({
  save: jest.fn(async (sections) => new ProjectSnapshot('new', now, sections)),
  findLatest: jest.fn(),
  findLatestBefore: jest.fn().mockResolvedValue(null),
  saveDigest: jest.fn().mockResolvedValue(undefined),
  findLastDigest: jest.fn().mockResolvedValue(null),
});

describe('RefreshProjectSnapshotUseCase', () => {
  it('keeps the previous text of a failed source and skips unconfigured ones', async () => {
    const snapshots = repo();
    const old = new Date('2026-09-22T06:00:00Z');
    snapshots.findLatest.mockResolvedValue(
      new ProjectSnapshot('old', old, [
        {
          source: 'code',
          ok: true,
          fetchedAt: old,
          text: 'yesterday PRs',
          error: null,
        },
      ]),
    );
    const useCase = new RefreshProjectSnapshotUseCase(
      [
        source('issues', 'ABC-1 | Open'),
        source('code', new Error('github responded 500')),
        source('docs', 'unused', false),
      ] as any,
      snapshots as any,
    );

    const snapshot = await useCase.execute(now);

    expect(snapshot.sections).toEqual([
      {
        source: 'issues',
        ok: true,
        fetchedAt: now,
        text: 'ABC-1 | Open',
        error: null,
      },
      {
        source: 'code',
        ok: false,
        fetchedAt: old,
        text: 'yesterday PRs',
        error: 'github responded 500',
      },
    ]);
  });

  it('keeps per-person data of a failed source', async () => {
    const snapshots = repo();
    const old = new Date('2026-09-22T06:00:00Z');
    snapshots.findLatest.mockResolvedValue(
      new ProjectSnapshot('old', old, [
        {
          source: 'issues',
          ok: true,
          fetchedAt: old,
          text: 'old',
          error: null,
          details: { people: { Ann: { open: [], done14: [] } } },
        },
      ]),
    );
    const useCase = new RefreshProjectSnapshotUseCase(
      [source('issues', new Error('jira 503'))] as any,
      snapshots as any,
    );
    const [section] = (await useCase.execute(now)).sections;
    expect(section.ok).toBe(false);
    expect(section.details).toEqual({
      people: { Ann: { open: [], done14: [] } },
    });
  });

  it('puts the change since yesterday and since a week ago on top of a section', async () => {
    const snapshots = repo();
    const at = (iso: string, open: number) =>
      new ProjectSnapshot(iso, new Date(iso), [
        {
          source: 'issues',
          ok: true,
          fetchedAt: new Date(iso),
          text: 'old',
          error: null,
          metrics: { open, stale: 2 },
        },
      ]);
    snapshots.findLatest.mockResolvedValue(null);
    snapshots.findLatestBefore.mockImplementation(async (d: Date) =>
      d.getTime() === Date.UTC(2026, 8, 23)
        ? at('2026-09-22T05:00:00Z', 40)
        : at('2026-09-16T05:00:00Z', 35),
    );
    const useCase = new RefreshProjectSnapshotUseCase(
      [
        source('issues', {
          text: 'metrics block',
          metrics: { open: 44, stale: 2 },
        }),
      ] as any,
      snapshots as any,
    );

    const [section] = (await useCase.execute(now)).sections;

    expect(section.metrics).toEqual({ open: 44, stale: 2 });
    expect(section.text).toBe(
      '## Trend (computed)\n' +
        'Since 2026-09-22: open items 40 → 44 (+4)\n' +
        'Since 2026-09-16: open items 35 → 44 (+9)\n\n' +
        'metrics block',
    );
  });
});

const knowledge = {
  all: jest
    .fn()
    .mockResolvedValue([{ key: 'map:api', text: 'API map', updatedAt: now }]),
  upsert: jest.fn(),
  remove: jest.fn(),
};
const code = {
  isConfigured: () => true,
  repos: () => ['api'],
  searchCode: jest.fn(),
  readFile: jest.fn(),
  listDir: jest.fn(),
  pullRequest: jest.fn(),
};
const staging = { tiers: () => [], roles: () => [], target: jest.fn() };
const collab = {
  isConfigured: () => false,
  fileKeys: () => [],
  recentComments: jest.fn(),
  getIssue: jest.fn(),
  getNodes: jest.fn(),
  imageLink: jest.fn(),
};
const actions = {
  create: jest.fn(),
  claim: jest.fn(),
  latestPending: jest.fn(),
  recent: jest.fn(),
  finish: jest.fn(),
  cancel: jest.fn(),
};

describe('AnswerProjectQuestionUseCase', () => {
  const ai = {
    answer: jest.fn().mockResolvedValue('ON TRACK'),
    digest: jest.fn(),
  };
  const refresh = { execute: jest.fn() };
  beforeEach(() => jest.clearAllMocks());

  it('tells the model when the asker may not have code read', async () => {
    const snapshots = repo();
    snapshots.findLatest.mockResolvedValue(
      new ProjectSnapshot('s', new Date('2026-09-23T05:00:00Z'), []),
    );
    ai.answer.mockClear();
    const useCase = new AnswerProjectQuestionUseCase(
      snapshots as any,
      refresh as any,
      ai as any,
      config,
      knowledge as any,
      code as any,
      staging as any,
      actions as any,
      collab as any,
      collab as any,
      collab as any,
    );
    await useCase.execute(
      'B: review PR 12',
      [],
      { chatId: 1, requesterId: 2, canReadCode: false },
      now,
    );
    expect(ai.answer.mock.calls[0][0].question).toContain(
      'cannot have code read or PRs reviewed in depth',
    );
  });

  it('answers from a fresh snapshot with the date line in front of the question', async () => {
    const snapshots = repo();
    snapshots.findLatest.mockResolvedValue(
      new ProjectSnapshot('s', new Date('2026-09-23T05:00:00Z'), []),
    );
    const useCase = new AnswerProjectQuestionUseCase(
      snapshots as any,
      refresh as any,
      ai as any,
      config,
      knowledge as any,
      code as any,
      staging as any,
      actions as any,
      collab as any,
      collab as any,
      collab as any,
    );

    await useCase.execute(
      'A: how are we doing?',
      [],
      { chatId: 1, requesterId: 1 },
      now,
    );

    expect(refresh.execute).not.toHaveBeenCalled();
    const request = ai.answer.mock.calls[0][0];
    expect(request.brief).toBe('Team: A (mobile)');
    expect(request.knowledge).toBe(
      '<doc key="map:api" updated="2026-09-23">\nAPI map\n</doc>',
    );
    expect(request.tools.specs.map((t: { name: string }) => t.name)).toEqual([
      'search_code',
      'read_file',
      'list_dir',
      'get_pull_request',
      'staging_lookup',
      'propose_create_brand',
      'staging_get_brand',
      'propose_brand_action',
      'propose_update_store',
      'propose_create_property',
      'propose_property_action',
      'release_checklist',
      'offer_choices',
    ]);
    expect(request.question).toBe(
      'Today is Wednesday 2026-09-23. Release date 2026-09-30: 5 working days left.\n\nA: how are we doing?',
    );
  });

  it('builds a snapshot inline only when there is none at all', async () => {
    const snapshots = repo();
    snapshots.findLatest.mockResolvedValue(null);
    refresh.execute.mockResolvedValue(new ProjectSnapshot('r', now, []));
    const useCase = new AnswerProjectQuestionUseCase(
      snapshots as any,
      refresh as any,
      ai as any,
      config,
      knowledge as any,
      code as any,
      staging as any,
      actions as any,
      collab as any,
      collab as any,
      collab as any,
    );
    await useCase.execute('q', [], { chatId: 1, requesterId: 1 }, now);
    expect(refresh.execute).toHaveBeenCalledWith(now);
  });

  it('answers from a stale snapshot instead of rebuilding it inside the webhook', async () => {
    const snapshots = repo();
    snapshots.findLatest.mockResolvedValue(
      new ProjectSnapshot('old', new Date('2026-09-20T05:00:00Z'), []),
    );
    const useCase = new AnswerProjectQuestionUseCase(
      snapshots as any,
      refresh as any,
      ai as any,
      config,
      knowledge as any,
      code as any,
      staging as any,
      actions as any,
      collab as any,
      collab as any,
      collab as any,
    );
    const started = Date.now();
    await useCase.execute('q', [], { chatId: 1, requesterId: 1 }, now);
    expect(refresh.execute).not.toHaveBeenCalled();
    const request = ai.answer.mock.calls[ai.answer.mock.calls.length - 1][0];
    expect(request.deadline).toBeGreaterThanOrEqual(started + 239_000);
    expect(request.deadline).toBeLessThanOrEqual(Date.now() + 240_000);
    request.tools.close();
  });
});

const chats = (ids: number[]) => ({
  isEnabled: jest.fn(),
  enable: jest.fn(),
  disable: jest.fn(),
  isDisabled: jest.fn().mockResolvedValue(false),
  clear: jest.fn(),
  digestChats: jest.fn().mockResolvedValue(ids),
});

describe('PostDailyDigestUseCase', () => {
  const ai = {
    answer: jest.fn(),
    digest: jest.fn().mockResolvedValue('digest text'),
  };
  const telegram = {
    sendMessage: jest.fn(),
    sendTyping: jest.fn(),
    getBotInfo: jest.fn(),
    answerCallback: jest.fn().mockResolvedValue(undefined),
    clearButtons: jest.fn().mockResolvedValue(undefined),
    sendWithButtons: jest.fn().mockResolvedValue(1),
    setButtons: jest.fn().mockResolvedValue(undefined),
    isMember: jest.fn().mockResolvedValue(false),
  };
  const refresh = {
    execute: jest.fn().mockResolvedValue(new ProjectSnapshot('r', now, [])),
  };
  beforeEach(() => jest.clearAllMocks());

  it('refreshes, writes the digest and posts it to the digest chat', async () => {
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      config,
      chats([]),
      knowledge as any,
    );
    await expect(useCase.execute(now)).resolves.toEqual({ posted: true });
    expect(refresh.execute).toHaveBeenCalled();
    expect(telegram.sendMessage).toHaveBeenCalledWith(-100, 'digest text');
  });

  it('tells the owner once when the API spend limit is used up, and ends cleanly', async () => {
    const limit = new Error(
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2026-11-01 at 00:00 UTC."}}',
    );
    ai.digest.mockRejectedValueOnce(limit).mockRejectedValueOnce(limit);
    const claimed = new Set<string>();
    const alerts = {
      claim: jest.fn(async (chat: number, key: string) => {
        const fresh = !claimed.has(`${chat}:${key}`);
        claimed.add(`${chat}:${key}`);
        return fresh;
      }),
      release: jest.fn(),
      releaseStale: jest.fn(),
    };
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      { ...config, ownerId: 5 },
      chats([]),
      knowledge as any,
      undefined,
      undefined,
      undefined,
      alerts,
    );
    await expect(useCase.execute(now)).resolves.toEqual({ posted: false });
    await expect(useCase.execute(now)).resolves.toEqual({ posted: false });
    expect(alerts.claim).toHaveBeenCalledWith(5, 'ai-limit:2026-11-01', now);
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage.mock.calls[0][0]).toBe(5);
    expect(telegram.sendMessage.mock.calls[0][1]).toContain(
      'до 2026-11-01 00:00 UTC',
    );
  });

  it('still fails the run on any other model error', async () => {
    ai.digest.mockRejectedValueOnce(new Error('529 overloaded'));
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      config,
      chats([]),
      knowledge as any,
    );
    await expect(useCase.execute(now)).rejects.toThrow('529 overloaded');
  });

  it('gives the model the team from the admin page and tags only them', async () => {
    ai.digest.mockResolvedValueOnce(
      '- Tomas: test the build\n- @client: approve',
    );
    const runtime = {
      current: jest.fn().mockResolvedValue({
        ...config,
        telegramUsernames: { Tomas: 'tomas_qa' },
        teamRoles: { Tomas: 'QA' },
      }),
    };
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      config,
      chats([]),
      knowledge as any,
      undefined,
      runtime as any,
    );
    await useCase.execute(now);
    expect(ai.digest.mock.calls[0][0].question).toContain(
      '- Tomas — QA — @tomas_qa',
    );
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      -100,
      '- Tomas (@tomas_qa): test the build\n- client: approve',
    );
  });

  it('shows the previous digest to the model and stores the new one', async () => {
    const snapshots = repo();
    snapshots.findLastDigest.mockResolvedValue({
      createdAt: new Date('2026-09-22T05:00:00Z'),
      text: 'yesterday: AT RISK',
    });
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      config,
      chats([]),
      knowledge as any,
      snapshots as any,
    );
    await useCase.execute(now);
    expect(snapshots.findLastDigest).toHaveBeenCalledWith(now);
    expect(ai.digest.mock.calls[0][0].history).toEqual([
      {
        userText: expect.stringContaining('(2026-09-22)'),
        botResponse: 'yesterday: AT RISK',
      },
    ]);
    expect(snapshots.saveDigest).toHaveBeenCalledWith('r', 'digest text');
  });

  it('does not remember a digest nobody received or an error reply', async () => {
    const snapshots = repo();
    const build = () =>
      new PostDailyDigestUseCase(
        refresh as any,
        ai as any,
        telegram,
        config,
        chats([]),
        knowledge as any,
        snapshots as any,
      );
    telegram.sendMessage.mockRejectedValueOnce(new Error('bot removed'));
    await build().execute(now);
    ai.digest.mockResolvedValueOnce(PM_UNAVAILABLE_REPLY);
    await build().execute(now);
    expect(snapshots.saveDigest).not.toHaveBeenCalled();
  });

  it('only refreshes when no digest chat is configured', async () => {
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      {
        ...config,
        digestChatId: null,
      },
      chats([]),
      knowledge as any,
    );
    await expect(useCase.execute(now)).resolves.toEqual({ posted: false });
    expect(ai.digest).not.toHaveBeenCalled();
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('in personal mode writes only to the owner, about one person, with rated proposals', async () => {
    const at = now;
    const personalSnapshot = new ProjectSnapshot('p', at, [
      {
        source: 'issues',
        ok: true,
        fetchedAt: at,
        text: [
          'ABC-1 | In Progress | Story | High | Max Brenner | by Anna | Login',
          'ABC-9 | Open | Task | Low | Lena Ward | by Anna | Filters',
        ].join('\n'),
        error: null,
      },
    ]);
    refresh.execute.mockResolvedValueOnce(personalSnapshot);
    ai.digest.mockResolvedValueOnce(
      'Today: ABC-1\n\n```proposals\n[{"keys":["ABC-1"],"kind":"backend","blocker":"Auth not on dev","step":"Ask for a deploy","ask":"Lena Ward","draft":null}]\n```',
    );
    const runtime = {
      current: jest
        .fn()
        .mockResolvedValue({ ...config, focusPerson: 'Max Brenner' }),
    };
    const proposals = {
      recent: jest.fn().mockResolvedValue([
        {
          id: 'old00001',
          fingerprint: 'design|ABC-1',
          keys: ['ABC-1'],
          kind: 'design',
          blocker: 'b',
          step: 'Ping the designer',
          ask: null,
          draft: null,
          status: 'rejected',
          createdAt: now,
          ratedAt: now,
        },
      ]),
      add: jest.fn(async (drafts) =>
        drafts.map((d: object, i: number) => ({
          ...d,
          id: `0000000${i}`,
          status: 'sent',
        })),
      ),
      rate: jest.fn(),
    };
    const pmChats = chats([-300]);
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      { ...config, ownerId: 5 },
      pmChats,
      knowledge as any,
      undefined,
      runtime as any,
      proposals,
    );
    await expect(useCase.execute(now)).resolves.toEqual({ posted: true });
    const request = ai.digest.mock.calls[0][0];
    expect(request.snapshot).toContain('ABC-1 |');
    expect(request.snapshot).not.toContain('ABC-9 |');
    expect(request.question).toContain('morning brief for Max Brenner');
    expect(request.question).toContain('NOT USEFUL: [design] ABC-1');
    expect(telegram.sendMessage.mock.calls).toEqual([[5, 'Today: ABC-1']]);
    expect(telegram.sendWithButtons).toHaveBeenCalledWith(
      5,
      expect.stringContaining('Шаг: Ask for a deploy'),
      [
        [
          { text: '✅ Беру', data: 'pp:00000000:a' },
          { text: '⏳ Позже', data: 'pp:00000000:s' },
          { text: '❌ Не то', data: 'pp:00000000:r' },
        ],
      ],
    );
  });

  it('in personal mode folds the feed news and QA returns into the one brief', async () => {
    refresh.execute.mockResolvedValueOnce(
      new ProjectSnapshot('p', now, [
        {
          source: 'issues',
          ok: true,
          fetchedAt: now,
          text: 'ABC-1 | QA Failed | Bug | High | Max Brenner | by Anna | Login',
          error: null,
        },
      ]),
    );
    ai.digest.mockResolvedValueOnce(
      'Returned by QA: ABC-1\n\n```proposals\n[{"keys":["ABC-1"],"kind":"qa","blocker":"Android not checked","step":"Retest on Android","ask":null,"draft":null},{"keys":["ABC-2"],"kind":"backend","blocker":"No endpoint","step":"Ask for it","ask":"Lena Ward","draft":null}]\n```',
    );
    const runtime = {
      current: jest
        .fn()
        .mockResolvedValue({ ...config, focusPerson: 'Max Brenner' }),
    };
    const proposals = {
      recent: jest.fn().mockResolvedValue([]),
      add: jest.fn(async (drafts) =>
        drafts.map((d: object, i: number) => ({
          ...d,
          id: `0000000${i}`,
          status: 'sent',
        })),
      ),
      rate: jest.fn(),
    };
    const batch = {
      off: false,
      read: 1,
      more: false,
      events: [
        {
          id: 'fail:m2',
          kind: 'fail' as const,
          key: 'ABC-1',
          title: 'Login',
          at: '2026-09-22T16:03:00Z',
          by: 'Quinn Tester',
          lines: ['❌ Still broken on Android'],
          attempt: 1,
        },
      ],
      commit: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const personFeed = {
      collect: jest.fn().mockResolvedValue(batch),
      returnsBlock: jest
        .fn()
        .mockResolvedValue('<qa_returns person="Max Brenner">…</qa_returns>'),
    };
    const build = () =>
      new PostDailyDigestUseCase(
        refresh as any,
        ai as any,
        telegram,
        { ...config, ownerId: 5 },
        chats([]),
        knowledge as any,
        undefined,
        runtime as any,
        proposals,
        undefined,
        personFeed as any,
      );
    await expect(build().execute(now)).resolves.toEqual({ posted: true });
    const { question } = ai.digest.mock.calls[0][0];
    expect(question).toContain('ONE Telegram message');
    expect(question).toContain('ABC-1 RETURNED BY QA (Quinn Tester)');
    expect(question).toContain('<qa_returns person="Max Brenner">');
    // The morning is two messages at most: the brief, and every proposal
    // under one message with a row of buttons each
    expect(telegram.sendMessage.mock.calls).toEqual([
      [5, 'Returned by QA: ABC-1'],
    ]);
    expect(telegram.sendWithButtons).toHaveBeenCalledTimes(1);
    const [, text, buttons] = telegram.sendWithButtons.mock.calls[0];
    expect(text).toContain('1. 💡 ABC-1 · Android not checked');
    expect(text).toContain('2. 💡 ABC-2 · No endpoint');
    expect(buttons.map((row: { text: string }[]) => row[0].text)).toEqual([
      '1 · ✅ Беру',
      '2 · ✅ Беру',
    ]);
    // The news was told by the brief: the feed cron must not repeat it
    expect(batch.commit).toHaveBeenCalledTimes(1);
    expect(batch.release).not.toHaveBeenCalled();

    // A brief that did not go out gives the news back to the feed
    jest.clearAllMocks();
    refresh.execute.mockResolvedValueOnce(new ProjectSnapshot('p', now, []));
    ai.digest.mockResolvedValueOnce('Brief');
    telegram.sendMessage.mockRejectedValueOnce(new Error('blocked'));
    await expect(build().execute(now)).resolves.toEqual({ posted: false });
    expect(batch.release).toHaveBeenCalledTimes(1);
    expect(batch.commit).not.toHaveBeenCalled();

    // A tracker that cannot be read costs the brief only these blocks
    jest.clearAllMocks();
    refresh.execute.mockResolvedValueOnce(new ProjectSnapshot('p', now, []));
    ai.digest.mockResolvedValueOnce('Brief');
    personFeed.collect.mockRejectedValueOnce(new Error('MCP did not connect'));
    await expect(build().execute(now)).resolves.toEqual({ posted: true });
    expect(ai.digest.mock.calls[0][0].question).not.toContain(
      '<new_for_you note=',
    );
  });

  it('also posts to chats switched on with /pm_on, once each', async () => {
    const useCase = new PostDailyDigestUseCase(
      refresh as any,
      ai as any,
      telegram,
      config,
      chats([-100, -300]),
      knowledge as any,
    );
    await useCase.execute(now);
    expect(
      telegram.sendMessage.mock.calls.map((c) => c[0]).sort((a, b) => a - b),
    ).toEqual([-300, -100]);
  });
});
