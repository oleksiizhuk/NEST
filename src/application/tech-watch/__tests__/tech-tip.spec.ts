import { FeedItem } from '@application/tech-watch/tech-feed.interface';
import {
  capPerSource,
  fitMessage,
  forPrompt,
  isNothing,
  itemKey,
  MESSAGE_MAX,
  pickFresh,
  plainText,
  tipMessage,
  tipTitle,
} from '@application/tech-watch/tech-tip';

const now = new Date('2026-11-27T05:30:00Z');

const item = (
  source: string,
  id: string,
  publishedAt: string | null,
  over: Partial<FeedItem> = {},
): FeedItem => ({
  source,
  id,
  title: `${source} ${id}`,
  url: `https://example.test/${source}/${id}`,
  publishedAt,
  summary: '',
  ...over,
});

describe('pickFresh', () => {
  it('keeps the last 14 days and drops older, undated and far-future items', () => {
    const picked = pickFresh(
      [
        item('a', 'today', '2026-11-27T05:00:00Z'),
        item('a', 'edge', '2026-11-13T06:00:00Z'),
        item('a', 'old', '2026-11-13T05:00:00Z'),
        item('a', 'undated', null),
        item('a', 'garbage', 'yesterday-ish'),
        // A feed whose clock runs a few hours ahead is still news
        item('a', 'ahead', '2026-11-27T20:00:00Z'),
        item('a', 'future', '2026-12-05T00:00:00Z'),
      ],
      now,
    );

    expect(picked.map((i) => i.id)).toEqual(['today', 'edge', 'ahead']);
  });

  it('keeps one of the items a feed lists twice', () => {
    const picked = pickFresh(
      [
        item('a', 'x', '2026-11-26T00:00:00Z'),
        item('a', 'x', '2026-11-26T00:00:00Z'),
        // The same id in another feed is another item
        item('b', 'x', '2026-11-26T00:00:00Z'),
      ],
      now,
    );

    expect(picked.map(itemKey)).toEqual(['a:x', 'b:x']);
  });
});

describe('capPerSource', () => {
  it('takes the newest few of a noisy feed and leaves room for the rest', () => {
    const noisy = Array.from({ length: 10 }, (_, n) =>
      item(
        'releases',
        `r${n}`,
        `2026-11-${String(26 - n).padStart(2, '0')}T00:00:00Z`,
      ),
    );
    const blog = item('blog', 'post', '2026-11-15T00:00:00Z');

    const capped = capPerSource([blog, ...noisy.reverse()]);

    expect(capped.map((i) => i.id)).toEqual(['r0', 'r1', 'r2', 'r3', 'post']);
  });

  it('caps the total, newest first', () => {
    const items = ['a', 'b', 'c'].flatMap((source, s) =>
      [0, 1].map((n) =>
        item(source, `${n}`, `2026-11-2${6 - s - n * 3}T00:00:00Z`),
      ),
    );

    expect(capPerSource(items, 2, 3).map(itemKey)).toEqual([
      'a:0',
      'b:0',
      'c:0',
    ]);
  });
});

describe('forPrompt', () => {
  it('cuts the summary at a word and makes fields one line', () => {
    const shown = forPrompt(
      item('a', 'x', '2026-11-26T00:00:00Z', {
        title: 'Release\n  notes',
        summary: 'word '.repeat(200),
      }),
    );

    expect(shown.title).toBe('Release notes');
    expect(shown.summary.length).toBeLessThanOrEqual(400);
    expect(shown.summary.endsWith('word…')).toBe(true);
    // The key does not depend on the cut
    expect(itemKey(shown)).toBe('a:x');
  });
});

describe('isNothing', () => {
  it('recognises the marker alone on the first line', () => {
    expect(isNothing('NOTHING')).toBe(true);
    expect(isNothing('\n  **NOTHING.**\n')).toBe(true);
    expect(isNothing('nothing\nНи один пункт не тянет на совет.')).toBe(true);
  });

  it('does not mistake a tip for it', () => {
    expect(isNothing('Nothing changes in SDK 56 for you, but…')).toBe(false);
    expect(isNothing('Expo SDK 56\nNOTHING')).toBe(false);
    expect(isNothing('')).toBe(false);
  });
});

describe('plainText', () => {
  it('removes the markdown a model slips in and keeps the links', () => {
    expect(
      plainText(
        [
          '## **Expo SDK 56**',
          '',
          '',
          '',
          'Вышел [SDK 56](https://expo.test/sdk-56). Запустите `npx expo-doctor`.',
          '```bash',
          'npx expo install --fix',
          '```',
          '- [https://a.test/x](https://a.test/x)',
        ].join('\n'),
      ),
    ).toBe(
      [
        'Expo SDK 56',
        '',
        'Вышел SDK 56: https://expo.test/sdk-56. Запустите npx expo-doctor.',
        '',
        'npx expo install --fix',
        '',
        '- https://a.test/x',
      ].join('\n'),
    );
  });

  it('leaves names with underscores and plain bullets alone', () => {
    const text = '- EXPO_PUBLIC_API_URL и __DEV__ не трогаем\n* пункт';
    expect(plainText(text)).toBe(text);
  });
});

describe('fitMessage', () => {
  it('leaves a message that fits untouched', () => {
    expect(fitMessage('a'.repeat(MESSAGE_MAX))).toBe('a'.repeat(MESSAGE_MAX));
  });

  it('cuts at a line when most of the text stays', () => {
    const text = `${'Строка совета. '
      .repeat(70)
      .trim()}\nЕщё на радаре:\n${'x'.repeat(600)}`;

    const fitted = fitMessage(text);

    expect(fitted.length).toBeLessThanOrEqual(MESSAGE_MAX);
    expect(fitted.endsWith('Ещё на радаре:…')).toBe(true);
  });

  it('never cuts a link in half', () => {
    const link = `https://example.test/${'a'.repeat(120)}`;
    const text = `${'слово '.repeat(240)}${link} хвост`;

    const fitted = fitMessage(text);

    expect(fitted.length).toBeLessThanOrEqual(MESSAGE_MAX);
    expect(fitted.endsWith('слово…')).toBe(true);
    expect(fitted).not.toContain('https://');
  });

  it('cuts a text without a single space too', () => {
    expect(fitMessage('a'.repeat(3000)).length).toBe(MESSAGE_MAX);
  });
});

describe('tipMessage / tipTitle', () => {
  it('marks the message and caps it at 1500 characters', () => {
    expect(tipMessage('**Expo SDK 56**\nТекст')).toBe('💡 Expo SDK 56\nТекст');
    expect(tipMessage('слово '.repeat(1000)).length).toBeLessThanOrEqual(1500);
  });

  it('takes the first line as the title', () => {
    expect(tipTitle('\n# Expo SDK 56: пора обновляться\n\nВышел…')).toBe(
      'Expo SDK 56: пора обновляться',
    );
    expect(tipTitle('x'.repeat(500)).length).toBeLessThanOrEqual(160);
  });
});
