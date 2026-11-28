import type { CallbackQuery, Message } from 'grammy/types';
import { IncomingTelegramMessage } from '@application/telegram/incoming-telegram-message';
import { parseCheckData } from '@application/project-manager/use-cases/run-consistency-audit.use-case';

export const mapToIncoming = (msg: Message): IncomingTelegramMessage | null => {
  // A migration service message may come without a sender; it still matters
  if (!msg.from && !msg.migrate_from_chat_id) return null;
  const from = msg.from ?? { id: 0, first_name: '' };

  return {
    chatId: msg.chat.id,
    chatType: msg.chat.type,
    chatTitle: msg.chat.title ?? null,
    text: msg.text ?? null,
    from: {
      id: from.id,
      username: 'username' in from ? from.username ?? null : null,
      firstName: from.first_name || null,
      lastName: 'last_name' in from ? from.last_name ?? null : null,
    },
    replyToBotId: msg.reply_to_message?.from?.id,
    ...(msg.migrate_from_chat_id
      ? { migrateFromChatId: msg.migrate_from_chat_id }
      : {}),
  };
};

// Callback data written by the bot: "c:<id>" confirm, "x:<id>" cancel,
// "o:<n>" the n-th option, "f:+:<token>" / "f:-:<token>" feedback,
// "ck:<run>:<t|d><n>" an audit checklist item, "pp:<id>:<a|s|r|x>" a rating
// of an unblock proposal, "rp:<n>" a person picked for /report, "qf" the
// analysis of QA returns (the /fails command). An option's
// meaning (and a picked person's name) is its button label, read back from
// the message itself, so nothing has to be stored for it.
const ACTION_ID = /^[A-Z0-9]{1,16}$/i;
const FEEDBACK = /^f:([+-]):([a-z0-9]{6,16})$/i;
const APPROVE = /^a:([+-]):([a-f0-9]{32})$/;
const PROPOSAL = /^pp:([a-f0-9]{8}):([asrx])$/;
const PERSON = /^rp:\d{1,3}$/;
const FAILS = 'qf';

// The proposals a message's buttons belong to, in row order
const proposalIds = (
  message: NonNullable<CallbackQuery['message']>,
): string[] => {
  const rows =
    'reply_markup' in message
      ? message.reply_markup?.inline_keyboard ?? []
      : [];
  const ids: string[] = [];
  for (const button of rows.flat()) {
    const id =
      'callback_data' in button
        ? (button.callback_data ?? '').match(PROPOSAL)?.[1]
        : undefined;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
};

// The label of the pressed button; an inaccessible (too old) message
// carries no keyboard
const pressedLabel = (
  message: NonNullable<CallbackQuery['message']>,
  data: string,
): string | null => {
  const rows =
    'reply_markup' in message
      ? message.reply_markup?.inline_keyboard ?? []
      : [];
  const button = rows
    .flat()
    .find((b) => 'callback_data' in b && b.callback_data === data);
  return button ? button.text : null;
};

export const mapCallbackToIncoming = (
  query: CallbackQuery,
): IncomingTelegramMessage | null => {
  const message = query.message;
  const data = query.data ?? '';
  if (!message || !data) return null;
  const [prefix, value = ''] = data.split(':', 2);

  let text: string;
  let kind: NonNullable<IncomingTelegramMessage['callback']>['kind'];
  let approval: { approve: boolean; token: string } | null = null;
  const approveMatch = data.match(APPROVE);
  let feedback: { vote: 1 | -1; token: string } | null = null;
  const vote = data.match(FEEDBACK);
  const check = prefix === 'ck' ? parseCheckData(data) : null;
  const rated = data.match(PROPOSAL);
  let proposal: {
    id: string;
    action: 'a' | 's' | 'r' | 'x';
    siblings: string[];
  } | null = null;
  let person: string | null = null;
  if (PERSON.test(data)) {
    // Without a readable label (a picker too old to read) it is still a
    // press to answer, so its spinner stops; there is just no name
    person = pressedLabel(message, data);
    kind = 'person';
    text = person ? `Отчёт: ${person}` : 'Отчёт';
  } else if (rated) {
    kind = 'proposal';
    proposal = {
      id: rated[1],
      action: rated[2] as 'a' | 's' | 'r' | 'x',
      siblings: proposalIds(message),
    };
    text = '💡';
  } else if (data === FAILS) {
    // The same as typing the command; who may run it is checked there
    kind = 'option';
    text = '/fails';
  } else if (check) {
    kind = 'check';
    text = '☑️';
  } else if (approveMatch) {
    kind = 'approve';
    approval = { approve: approveMatch[1] === '+', token: approveMatch[2] };
    text = approveMatch[1] === '+' ? '✅' : '❌';
  } else if (vote) {
    kind = 'feedback';
    feedback = { vote: vote[1] === '+' ? 1 : -1, token: vote[2] };
    text = vote[1] === '+' ? '👍' : '👎';
  } else if ((prefix === 'c' || prefix === 'x') && ACTION_ID.test(value)) {
    kind = prefix === 'c' ? 'confirm' : 'cancel';
    text = `/${kind} ${value}`;
  } else if (prefix === 'o') {
    const label = pressedLabel(message, data);
    if (!label) return null;
    kind = 'option';
    text = `Выбираю вариант: ${label}`;
  } else {
    return null;
  }

  return {
    chatId: message.chat.id,
    chatType: message.chat.type,
    chatTitle: 'title' in message.chat ? message.chat.title ?? null : null,
    text,
    from: {
      id: query.from.id,
      username: query.from.username ?? null,
      firstName: query.from.first_name ?? null,
      lastName: query.from.last_name ?? null,
    },
    callback: {
      id: query.id,
      messageId: message.message_id,
      kind,
      ...(feedback ?? {}),
      ...(approval ?? {}),
      ...(check ? { check } : {}),
      ...(proposal ? { proposal } : {}),
      ...(person ? { person } : {}),
    },
  };
};
