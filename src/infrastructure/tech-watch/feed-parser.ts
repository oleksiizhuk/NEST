import { FeedItem } from '@application/tech-watch/tech-feed.interface';

// A small tolerant reader of RSS 2.0 and Atom: enough for blog and release
// feeds, no XML dependency. It works on whole <item> / <entry> blocks, so a
// feed cut off at the size cap still gives its complete (newest) entries.

// The prompt cuts further; this only keeps a whole blog post out of memory
const SUMMARY_MAX = 1200;
const TITLE_MAX = 300;

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
  trade: '™',
};

const fromCode = (code: number, fallback: string): string =>
  Number.isInteger(code) && code > 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : fallback;

export const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name) => {
    const key = String(name).toLowerCase();
    if (key.startsWith('#x'))
      return fromCode(parseInt(key.slice(2), 16), whole);
    if (key.startsWith('#')) return fromCode(parseInt(key.slice(1), 10), whole);
    return NAMED[key] ?? whole;
  });

// Tags that sit inside a sentence: removing them must not leave a gap
// ("<strong>Yoga</strong>:" is "Yoga:")
const INLINE_TAG =
  /<\/?(a|abbr|b|code|em|i|kbd|mark|s|small|span|strong|sub|sup|u)\b[^>]*>/gi;
// Zero-width characters, as in the "#" anchors next to blog headings
const INVISIBLE = /[\u200b-\u200d\u2060\ufeff]/g;

// Markup out, text kept: scripts and styles go with their content, block
// tags become spaces, runs of whitespace collapse
export const stripHtml = (html: string): string =>
  decodeEntities(
    html
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(INLINE_TAG, '')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim();

const escapeName = (name: string): string =>
  name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Raw content of the first <name>…</name> in the block
const inner = (block: string, name: string): string | null => {
  const tag = escapeName(name);
  const match = new RegExp(
    `<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}\\s*>`,
    'i',
  ).exec(block);
  return match ? match[1] : null;
};

// The first of these elements that has a value. CDATA is taken as written,
// anything else is entity-escaped once.
const value = (block: string, ...names: string[]): string => {
  for (const name of names) {
    const raw = inner(block, name);
    if (raw === null) continue;
    const found = /<!\[CDATA\[/.test(raw)
      ? raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      : decodeEntities(raw);
    if (found.trim()) return found.trim();
  }
  return '';
};

// A title is text, not markup: "<Activity>" in it is a component's name
const text = (block: string, ...names: string[]): string =>
  value(block, ...names)
    .replace(/\s+/g, ' ')
    .trim();

// Descriptions and release notes are HTML; one that is only an image
// leaves nothing, so the next element gets its turn
const html = (block: string, ...names: string[]): string => {
  for (const name of names) {
    const plain = stripHtml(value(block, name));
    if (plain) return plain;
  }
  return '';
};

const attribute = (tag: string, name: string): string => {
  const match = new RegExp(
    `\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`,
    'i',
  ).exec(tag);
  return match ? decodeEntities(match[2] ?? match[3] ?? '').trim() : '';
};

// RSS: <link>url</link>. Atom: <link href="url"/>, the page being
// rel="alternate" or no rel at all (others are self, enclosure, replies)
const link = (block: string): string => {
  const plain = text(block, 'link');
  if (plain) return plain;
  const tags = block.match(/<link\b[^>]*>/gi) ?? [];
  const page = tags.find((tag) => {
    const rel = attribute(tag, 'rel');
    return attribute(tag, 'href') && (!rel || rel === 'alternate');
  });
  return page ? attribute(page, 'href') : '';
};

const webUrl = (value: string): string => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.toString()
      : '';
  } catch {
    return '';
  }
};

const isoDate = (value: string): string | null => {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
};

const cap = (value: string, max: number): string =>
  value.length > max ? value.slice(0, max) : value;

const toItem = (source: string, block: string): FeedItem | null => {
  const title = text(block, 'title');
  const url = webUrl(link(block));
  // Without a title or a page to point at there is nothing to advise on
  if (!title || !url) return null;
  return {
    source,
    id: text(block, 'guid', 'id') || url,
    title: cap(title, TITLE_MAX),
    url,
    // When it was published, not when it was last edited, where both exist
    publishedAt: isoDate(
      text(block, 'pubDate', 'published', 'updated', 'dc:date'),
    ),
    summary: cap(
      html(block, 'description', 'summary', 'content:encoded', 'content'),
      SUMMARY_MAX,
    ),
  };
};

// Entries of an RSS 2.0 or Atom document in the feed's order. Throws when
// the text is not a feed at all (an error page, a login wall).
export function parseFeed(source: string, xml: string): FeedItem[] {
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) {
    throw new Error('not an RSS or Atom feed');
  }
  const blocks =
    xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi) ?? [];
  return blocks
    .map((block) => toItem(source, block))
    .filter((item): item is FeedItem => item !== null);
}
