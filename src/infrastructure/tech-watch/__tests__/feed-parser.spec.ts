import { readFileSync } from 'fs';
import { join } from 'path';
import {
  decodeEntities,
  parseFeed,
  stripHtml,
} from '@infrastructure/tech-watch/feed-parser';

const fixture = (name: string) =>
  readFileSync(join(__dirname, 'fixtures', name), 'utf8');

describe('parseFeed', () => {
  it('reads RSS 2.0: CDATA, entities, HTML in descriptions', () => {
    const items = parseFeed('blog', fixture('blog.rss.xml'));

    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({
      source: 'blog',
      id: 'https://blog.example.test/2026/11/19/native-0.88',
      // A component's name in a title is text, not a tag to strip
      title:
        'Example Native 0.88 - Variable Fonts, <Activity> & no breaking changes',
      url: 'https://blog.example.test/2026/11/19/native-0.88',
      publishedAt: '2026-11-19T00:00:00.000Z',
      // The short description wins over the whole post
      summary: 'Today we are excited to release Example Native 0.88!',
    });
    expect(items[1]).toEqual({
      source: 'blog',
      id: '114fce57-a45e-4d4e-a9ed-1c87b7875f26',
      title: 'Tools & tips: faster builds — part 2',
      url: 'https://blog.example.test/changelog/faster-builds?utm=a&ref=rss',
      publishedAt: '2026-11-10T15:15:37.000Z',
      summary: 'Builds are 40% faster & cheaper.',
    });
  });

  it('keeps an item without a date or summary, drops one without a web link', () => {
    const items = parseFeed('blog', fixture('blog.rss.xml'));

    expect(items[2]).toMatchObject({
      title: 'Only an article title',
      publishedAt: null,
      summary: '',
    });
    expect(items.map((i) => i.title)).not.toContain('No link at all');
    expect(items.map((i) => i.title)).not.toContain('A script link');
  });

  it('reads Atom: link by rel, published over updated, escaped HTML', () => {
    const items = parseFeed('releases', fixture('releases.atom.xml'));

    expect(items).toEqual([
      {
        source: 'releases',
        id: 'tag:code.example.test,2008:Repository/29028775/v0.89.0-rc.3',
        title: '0.89.0-rc.3',
        url: 'https://code.example.test/acme/native/releases/tag/v0.89.0-rc.3',
        publishedAt: '2026-11-24T13:51:42.000Z',
        summary:
          "Fixed Yoga: Fix quadratic layout time (ef01 by @dev) Text: Draw decorations when the view's frame did not change",
      },
      {
        source: 'releases',
        id: 'tag:code.example.test,2008:Repository/29028775/v0.88.2',
        title: 'v0.88.2 & friends',
        url: 'https://code.example.test/acme/native/releases/tag/v0.88.2',
        publishedAt: '2026-11-18T15:08:27.000Z',
        summary: 'A patch release',
      },
      {
        source: 'releases',
        id: 'tag:code.example.test,2008:Repository/29028775/v0.88.1',
        title: 'v0.88.1',
        url: 'https://code.example.test/acme/native/releases/tag/v0.88.1',
        publishedAt: '2026-11-01T10:00:00.000Z',
        summary: '',
      },
    ]);
  });

  it('gives the complete entries of a feed cut off in the middle', () => {
    const xml = fixture('releases.atom.xml');
    const cut = xml.slice(0, xml.indexOf('<summary>'));

    expect(parseFeed('releases', cut).map((i) => i.title)).toEqual([
      '0.89.0-rc.3',
    ]);
  });

  it('caps a long summary', () => {
    const xml = `<rss><channel><item><title>T</title><link>https://a.test/1</link><description>${'word '.repeat(
      2000,
    )}</description></item></channel></rss>`;

    expect(parseFeed('s', xml)[0].summary.length).toBe(1200);
  });

  it('refuses a page that is not a feed', () => {
    expect(() =>
      parseFeed('s', '<!DOCTYPE html><html><body>Sign in</body></html>'),
    ).toThrow('not an RSS or Atom feed');
    expect(parseFeed('s', '<rss version="2.0"><channel/></rss>')).toEqual([]);
  });
});

describe('stripHtml', () => {
  it('drops scripts, styles and comments with their content', () => {
    expect(
      stripHtml(
        '<style>p{color:red}</style><p>One</p><!-- note --><script>x()</script><p>two</p>',
      ),
    ).toBe('One two');
  });

  it('keeps inline markup inside its sentence and drops invisible characters', () => {
    expect(
      stripHtml(
        '<h2>Highlights<a href="#h">\u200b</a></h2><p>Use <code>expo-doctor</code>, <em>now</em>.</p>',
      ),
    ).toBe('Highlights Use expo-doctor, now.');
  });
});

describe('decodeEntities', () => {
  it('decodes named and numeric entities and leaves the rest', () => {
    expect(decodeEntities('a &lt; b &amp;&amp; c &#62; d &#x41; &nbsp;|')).toBe(
      'a < b && c > d A  |',
    );
    expect(decodeEntities('&unknown; &#0; AT&T')).toBe('&unknown; &#0; AT&T');
  });
});
