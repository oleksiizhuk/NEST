import type { CallbackQuery } from 'grammy/types';
import {
  mapCallbackToIncoming,
  mapToIncoming,
} from '@infrastructure/telegram/incoming-message.mapper';

const query = (data: string, keyboard = true): CallbackQuery =>
  ({
    id: 'cb1',
    data,
    chat_instance: 'x',
    from: { id: 7, is_bot: false, first_name: 'Dev', username: 'dev' },
    message: {
      message_id: 99,
      date: 1,
      chat: { id: -100, type: 'supergroup', title: 'Team' },
      ...(keyboard
        ? {
            reply_markup: {
              inline_keyboard: [
                [{ text: 'Galleria, Riyadh', callback_data: 'o:0' }],
                [{ text: 'Park Avenue', callback_data: 'o:1' }],
                [
                  { text: 'Ann Lee', callback_data: 'rp:0' },
                  { text: 'Карина Шевченко', callback_data: 'rp:1' },
                ],
              ],
            },
          }
        : {}),
    },
  } as unknown as CallbackQuery);

describe('mapCallbackToIncoming', () => {
  it('turns Confirm and Cancel presses into the matching commands', () => {
    expect(mapCallbackToIncoming(query('c:K7Q2A'))).toMatchObject({
      chatId: -100,
      chatType: 'supergroup',
      text: '/confirm K7Q2A',
      from: { id: 7, username: 'dev' },
      callback: { id: 'cb1', messageId: 99, kind: 'confirm' },
    });
    expect(mapCallbackToIncoming(query('x:K7Q2A'))?.text).toBe('/cancel K7Q2A');
  });

  it('reads an option label back from the pressed message', () => {
    expect(mapCallbackToIncoming(query('o:1'))).toMatchObject({
      text: 'Выбираю вариант: Park Avenue',
      callback: { kind: 'option' },
    });
  });

  it('reads the person picked for /report from the button label', () => {
    expect(mapCallbackToIncoming(query('rp:1'))).toMatchObject({
      text: 'Отчёт: Карина Шевченко',
      callback: { kind: 'person', person: 'Карина Шевченко', messageId: 99 },
    });
    // A picker too old to read is still a press, without a name
    const stale = mapCallbackToIncoming(query('rp:0', false));
    expect(stale?.callback).toMatchObject({ kind: 'person' });
    expect(stale?.callback?.person).toBeUndefined();
    expect(
      mapCallbackToIncoming(query('rp:7'))?.callback?.person,
    ).toBeUndefined();
    expect(mapCallbackToIncoming(query('rp:x'))).toBeNull();
  });

  it('reads a feedback vote and its token', () => {
    expect(mapCallbackToIncoming(query('f:-:abc123def456'))).toMatchObject({
      text: '👎',
      callback: { kind: 'feedback', vote: -1, token: 'abc123def456' },
    });
    expect(mapCallbackToIncoming(query('f:+:bad token'))).toBeNull();
  });

  it('reads an admin login approval', () => {
    const id = 'a'.repeat(32);
    expect(mapCallbackToIncoming(query(`a:-:${id}`))).toMatchObject({
      callback: { kind: 'approve', approve: false, token: id },
    });
    expect(mapCallbackToIncoming(query('a:+:short'))).toBeNull();
  });

  it('reads a press on an unblock proposal', () => {
    expect(mapCallbackToIncoming(query('pp:0a1b2c3d:r'))).toMatchObject({
      callback: { kind: 'proposal', proposal: { id: '0a1b2c3d', action: 'r' } },
    });
    expect(mapCallbackToIncoming(query('pp:0a1b2c3d:z'))).toBeNull();
    expect(mapCallbackToIncoming(query('pp:nothex!!:a'))).toBeNull();
  });

  it('names every proposal under the pressed message, in row order', () => {
    const press = query('pp:bbbbbbbb:a');
    (press.message as any).reply_markup.inline_keyboard = [
      [{ text: '1 · ❌ Не то — отмечено', callback_data: 'pp:aaaaaaaa:x' }],
      [
        { text: '2 · ✅ Беру', callback_data: 'pp:bbbbbbbb:a' },
        { text: '⏳ Позже', callback_data: 'pp:bbbbbbbb:s' },
        { text: '❌ Не то', callback_data: 'pp:bbbbbbbb:r' },
      ],
    ];
    expect(mapCallbackToIncoming(press)?.callback?.proposal).toEqual({
      id: 'bbbbbbbb',
      action: 'a',
      siblings: ['aaaaaaaa', 'bbbbbbbb'],
    });
    // A message too old to carry its keyboard still rates the pressed one
    expect(
      mapCallbackToIncoming(query('pp:bbbbbbbb:a', false))?.callback?.proposal,
    ).toEqual({ id: 'bbbbbbbb', action: 'a', siblings: [] });
  });

  it('turns the returns-analysis button into the /fails command', () => {
    expect(mapCallbackToIncoming(query('qf'))).toMatchObject({
      text: '/fails',
      callback: { kind: 'option', messageId: 99 },
    });
    expect(mapCallbackToIncoming(query('qf:1'))).toBeNull();
  });

  it('reads an audit checklist item from its button data', () => {
    expect(mapCallbackToIncoming(query('ck:0a1b2c3d:t3'))).toMatchObject({
      chatId: -100,
      text: expect.any(String),
      callback: {
        id: 'cb1',
        messageId: 99,
        kind: 'check',
        check: { runId: '0a1b2c3d', kind: 'tech', index: 3 },
      },
    });
    expect(
      mapCallbackToIncoming(query('ck:0a1b2c3d:d12'))?.callback?.check,
    ).toEqual({ runId: '0a1b2c3d', kind: 'design', index: 12 });
    expect(mapCallbackToIncoming(query('ck:0a1b2c3d:t3'))?.text).toBeTruthy();
  });

  it('drops malformed audit data', () => {
    for (const bad of [
      'ck:',
      'ck:0a1b2c3d',
      'ck:0a1b2c3d:',
      'ck:0a1b2c3d:x1',
      'ck:0a1b2c3d:t',
      'ck:0a1b2c3d:t100',
      'ck:0A1B2C3D:t1',
      'ck:0a1b2c3:t1',
      'ck:0a1b2c3d9:t1',
      'ck:0a1b2c3g:t1',
      'ck:0a1b2c3d:t1:extra',
      'ck:0a1b2c3d:t-1',
    ])
      expect(mapCallbackToIncoming(query(bad))).toBeNull();
  });

  it('drops unknown data, bad ids and options it cannot read', () => {
    expect(mapCallbackToIncoming(query('z:1'))).toBeNull();
    expect(mapCallbackToIncoming(query('c:K7 Q2A; rm'))).toBeNull();
    expect(mapCallbackToIncoming(query('o:5'))).toBeNull();
    expect(mapCallbackToIncoming(query('o:0', false))).toBeNull();
  });
});

describe('mapToIncoming migration', () => {
  it('keeps a migration service message even without a sender', () => {
    expect(
      mapToIncoming({
        message_id: 1,
        date: 1,
        chat: { id: -100777, type: 'supergroup', title: 'Team' },
        migrate_from_chat_id: -555,
      } as any),
    ).toMatchObject({
      chatId: -100777,
      migrateFromChatId: -555,
      from: { id: 0 },
    });
  });
});
