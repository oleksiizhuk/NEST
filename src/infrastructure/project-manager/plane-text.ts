// Plane stores descriptions and comments as HTML. Compact plain text for the
// model and for Telegram: paragraphs and list items on their own lines,
// checks and crosses kept, ticket links shrunk to the key, mentions as names.
const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&rsquo;': '’',
  '&lsquo;': '‘',
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&mdash;': '—',
  '&ndash;': '–',
  '&hellip;': '…',
};

// A mention is written "@[<user uuid>]" (also inside a mention component)
const MENTION = /@\[([0-9a-f-]{36})\]/gi;
const MENTION_TAG =
  /<mention-component[^>]*entity_identifier="([0-9a-f-]{36})"[^>]*>(?:\s*<\/mention-component>)?/gi;

export const mentionedIds = (html: string | null | undefined): string[] => {
  const text = html ?? '';
  return [
    ...new Set(
      [...text.matchAll(MENTION), ...text.matchAll(MENTION_TAG)].map((m) =>
        m[1].toLowerCase(),
      ),
    ),
  ];
};

export const planeHtmlToText = (
  html: string | null | undefined,
  maxChars: number,
  people: Map<string, string> = new Map(),
): string => {
  let s = html ?? '';
  const name = (id: string) => `@${people.get(id.toLowerCase()) ?? 'someone'}`;
  s = s.replace(MENTION_TAG, (_, id: string) => name(id));
  s = s.replace(MENTION, (_, id: string) => name(id));
  // A link to a ticket → its key; other links keep their text and address
  s = s.replace(
    /<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_, href: string, text: string) => {
      const key = href.match(/\/browse\/([A-Z][A-Z0-9]{1,9}-\d+)/);
      const label = text.replace(/<[^>]*>/g, '').trim();
      if (key) return label.includes(key[1]) ? label : `${label} ${key[1]}`;
      if (!/^https?:\/\//i.test(href)) return label;
      return label && label !== href ? `${label} (${href})` : href;
    },
  );
  s = s.replace(/<img[^>]*>/gi, ' [image] ');
  s = s.replace(/<li[^>]*>/gi, '\n- ');
  s = s.replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre)>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/t[dh]>/gi, ' | ');
  s = s.replace(/<[^>]*>/g, '');
  s = s.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
  s = s.replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? e);
  s = s
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    // "- " + a paragraph inside the item leaves the marker on its own line
    .reduce<string[]>((lines, l) => {
      if (!l) return lines;
      if (lines.length && lines[lines.length - 1] === '-') {
        lines[lines.length - 1] = `- ${l}`;
        return lines;
      }
      lines.push(l);
      return lines;
    }, [])
    .join('\n');
  return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s;
};
