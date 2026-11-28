import { HandleTelegramMessageUseCase } from '@application/telegram/use-cases/handle-telegram-message.use-case';

const OWNER = 1;
const BOT = { id: 42, username: 'nest_bot' };

const dm = (fromId: number, text: string) => ({
  chatId: fromId,
  chatType: 'private',
  chatTitle: null,
  text,
  from: { id: fromId, username: 'someone', firstName: 'X', lastName: null },
});

const RETURNS =
  '<qa_returns person="Max Brenner" window_days="30">\n- ABC-1 returned\n</qa_returns>';

describe('HandleTelegramMessageUseCase — /fails and grouped proposals', () => {
  const telegram = {
    sendMessage: jest.fn().mockResolvedValue(undefined),
    sendTyping: jest.fn().mockResolvedValue(undefined),
    getBotInfo: jest.fn().mockResolvedValue(BOT),
    answerCallback: jest.fn().mockResolvedValue(undefined),
    clearButtons: jest.fn().mockResolvedValue(undefined),
    sendWithButtons: jest.fn().mockResolvedValue(1),
    setButtons: jest.fn().mockResolvedValue(undefined),
    isMember: jest.fn().mockResolvedValue(false),
  };
  const repo = {
    save: jest.fn().mockResolvedValue(undefined),
    findByChatId: jest.fn().mockResolvedValue([]),
    setFeedback: jest.fn(),
    recentAnswers: jest.fn(),
  };
  const pmAnswer = { execute: jest.fn() };
  const personFeed = { available: jest.fn(), returnsBlock: jest.fn() };
  const proposals = { add: jest.fn(), recent: jest.fn(), rate: jest.fn() };

  const build = (withFeed = true, dmUsernames: string[] = []) => {
    const pm = {
      chatIds: [],
      digestChatId: null,
      releaseDate: null,
      projectBrief: '',
      maxSnapshotAgeHours: 30,
      actionUserIds: [],
      dmUsernames,
      team: [],
      focusPerson: 'Max Brenner',
    };
    return new HandleTelegramMessageUseCase(
      telegram,
      { generateReply: jest.fn() },
      repo as any,
      {
        ownerId: OWNER,
        mode: 'webhook',
        webhookSecret: 's',
        historySince: null,
      },
      pm,
      pmAnswer as any,
      { execute: jest.fn() } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      { current: jest.fn().mockResolvedValue(pm) } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      proposals,
      undefined,
      withFeed ? (personFeed as any) : undefined,
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    personFeed.available.mockResolvedValue(true);
    personFeed.returnsBlock.mockResolvedValue(RETURNS);
    pmAnswer.execute.mockResolvedValue({
      text: 'ABC-1: не проверен Android…',
      proposal: null,
      choices: [],
    });
  });

  it('runs the investigation through the model with the returns block', async () => {
    await build().execute(dm(OWNER, '/fails'));
    expect(pmAnswer.execute).toHaveBeenCalledTimes(1);
    const [question, , chat] = pmAnswer.execute.mock.calls[0];
    expect(question).toContain('Analyse why my fixes were returned by QA');
    expect(question).toContain(RETURNS);
    // The owner's deep look: the ticket tool, the PR and the code
    expect(chat).toMatchObject({ requesterId: OWNER, canReadCode: true });
    expect(telegram.sendMessage.mock.calls[0][1]).toBe(
      'ABC-1: не проверен Android…',
    );
    // Logged like any PM answer, so a follow-up question sees it
    expect(repo.save).toHaveBeenCalled();
  });

  it('costs no model call when nothing was returned', async () => {
    personFeed.returnsBlock.mockResolvedValue(null);
    await build().execute(dm(OWNER, '/fails'));
    expect(pmAnswer.execute).not.toHaveBeenCalled();
    expect(telegram.sendMessage.mock.calls[0][1]).toContain(
      'возвратов от QA по вашим задачам не нашёл',
    );
  });

  it('says where it works when the feed is off', async () => {
    personFeed.available.mockResolvedValue(false);
    await build().execute(dm(OWNER, '/fails'));
    expect(pmAnswer.execute).not.toHaveBeenCalled();
    expect(telegram.sendMessage.mock.calls[0][1]).toContain('в личном режиме');
    jest.clearAllMocks();
    await build(false).execute(dm(OWNER, '/fails'));
    expect(telegram.sendMessage.mock.calls[0][1]).toContain('в личном режиме');
  });

  it('the button under a notification is the same command', async () => {
    await build().execute({
      ...dm(OWNER, '/fails'),
      callback: { id: 'cb', messageId: 9, kind: 'option' as const },
    });
    expect(telegram.clearButtons).toHaveBeenCalledWith(OWNER, 9);
    expect(pmAnswer.execute.mock.calls[0][0]).toContain(RETURNS);
  });

  it('redraws every row of a message that carries several proposals', async () => {
    const rated = {
      id: 'bbbbbbbb',
      status: 'accepted',
      keys: [],
      kind: 'qa',
      blocker: 'b',
      step: 's',
    };
    proposals.rate.mockResolvedValueOnce(rated);
    proposals.recent.mockResolvedValueOnce([
      { id: 'aaaaaaaa', status: 'rejected' },
      { id: 'bbbbbbbb', status: 'sent' },
    ]);
    await build().execute({
      ...dm(OWNER, '💡'),
      callback: {
        id: 'cb',
        messageId: 7,
        kind: 'proposal' as const,
        proposal: {
          id: 'bbbbbbbb',
          action: 'a' as const,
          // The third one is too old to be read back: its row stays as sent
          siblings: ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'],
        },
      },
    });
    expect(telegram.setButtons).toHaveBeenCalledWith(OWNER, 7, [
      [{ text: '1 · ❌ Не то — отмечено', data: 'pp:aaaaaaaa:x' }],
      [{ text: '2 · ✅ Беру — отмечено', data: 'pp:bbbbbbbb:x' }],
      [
        { text: '3 · ✅ Беру', data: 'pp:cccccccc:a' },
        { text: '⏳ Позже', data: 'pp:cccccccc:s' },
        { text: '❌ Не то', data: 'pp:cccccccc:r' },
      ],
    ]);
  });

  it('a single proposal keeps its plain row', async () => {
    proposals.rate.mockResolvedValueOnce({
      id: 'aaaaaaaa',
      status: 'rejected',
    });
    await build().execute({
      ...dm(OWNER, '💡'),
      callback: {
        id: 'cb',
        messageId: 7,
        kind: 'proposal' as const,
        proposal: {
          id: 'aaaaaaaa',
          action: 'r' as const,
          siblings: ['aaaaaaaa'],
        },
      },
    });
    expect(proposals.recent).not.toHaveBeenCalled();
    expect(telegram.setButtons).toHaveBeenCalledWith(OWNER, 7, [
      [{ text: '❌ Не то — отмечено', data: 'pp:aaaaaaaa:x' }],
    ]);
  });
});
