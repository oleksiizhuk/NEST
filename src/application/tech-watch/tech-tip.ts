import { FeedItem } from '@application/tech-watch/tech-feed.interface';
import { NOTHING_MARKER } from '@application/tech-watch/tech-advisor.interface';

// Older news is no longer a tip; this also bounds what a first run sees
export const FRESH_DAYS = 14;
// Release feeds publish daily; a blog posts once a month
export const PER_SOURCE = 4;
export const MAX_ITEMS = 30;
export const TITLE_CHARS = 200;
export const SUMMARY_CHARS = 400;
// One Telegram message with room to spare (the limit is 4096)
export const MESSAGE_MAX = 1500;
export const PAST_TIPS = 10;

const DAY_MS = 86_400_000;
const KEY_MAX = 300;

// How an item is remembered as already used
export const itemKey = (item: FeedItem): string =>
  `${item.source}:${item.id}`.slice(0, KEY_MAX);

const time = (item: FeedItem): number =>
  item.publishedAt ? Date.parse(item.publishedAt) : NaN;

// Items published in the last `days`, each once. An item without a date is
// dropped: nothing tells whether it is news. A day of slack for feeds whose
// clock runs ahead.
export function pickFresh(
  items: FeedItem[],
  now: Date,
  days = FRESH_DAYS,
): FeedItem[] {
  const from = now.getTime() - days * DAY_MS;
  const to = now.getTime() + DAY_MS;
  const keys = new Set<string>();
  return items.filter((item) => {
    const at = time(item);
    if (Number.isNaN(at) || at < from || at > to) return false;
    const key = itemKey(item);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

// Newest first, at most `perSource` from one feed and `total` in all, so a
// noisy feed cannot crowd out the rest
export function capPerSource(
  items: FeedItem[],
  perSource = PER_SOURCE,
  total = MAX_ITEMS,
): FeedItem[] {
  const taken = new Map<string, number>();
  return [...items]
    .sort((a, b) => time(b) - time(a))
    .filter((item) => {
      const count = taken.get(item.source) ?? 0;
      if (count >= perSource) return false;
      taken.set(item.source, count + 1);
      return true;
    })
    .slice(0, total);
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

// Cut at a word, marked, never in the middle of a link
const cut = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  return `${(space > max / 2 ? head.slice(0, space) : head).trimEnd()}…`;
};

// The item as the model sees it: one-line fields, the summary cut short
export const forPrompt = (item: FeedItem): FeedItem => ({
  ...item,
  title: cut(oneLine(item.title), TITLE_CHARS),
  summary: cut(oneLine(item.summary), SUMMARY_CHARS),
});

// The marker alone on the first line, whatever is wrapped around it
export const isNothing = (raw: string): boolean => {
  const first =
    raw
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  return first.replace(/[^\p{L}]+/gu, '').toUpperCase() === NOTHING_MARKER;
};

// The gateway sends plain text, so markdown the model slips in would show
// as stray symbols
export const plainText = (raw: string): string =>
  raw
    .replace(/^\s*```.*$/gm, '')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) =>
      label === url ? url : `${label}: ${url}`,
    )
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// At most `max` characters: cut at a line when that keeps most of the text,
// else at a word, so a link is either whole or absent
export function fitMessage(text: string, max = MESSAGE_MAX): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const line = head.lastIndexOf('\n');
  const space = Math.max(line, head.lastIndexOf(' '));
  const at = line > max * 0.6 ? line : space > 0 ? space : head.length;
  return `${head.slice(0, at).trimEnd()}…`;
}

// What the owner gets: the model's text, cleaned, marked and capped
export const tipMessage = (raw: string): string =>
  fitMessage(`💡 ${plainText(raw)}`);

// The tip's first line: how it is remembered and shown back to the model
export const tipTitle = (raw: string): string =>
  cut(
    oneLine(
      plainText(raw)
        .split('\n')
        .find((l) => l.trim()) ?? '',
    ),
    160,
  );
