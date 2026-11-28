import { readFileSync } from 'fs';
import { join } from 'path';
import {
  HttpTechFeedReader,
  MAX_FEED_BYTES,
} from '@infrastructure/tech-watch/http-feed-reader';

const atom = readFileSync(
  join(__dirname, 'fixtures', 'releases.atom.xml'),
  'utf8',
);
const source = { name: 'releases', url: 'https://code.example.test/feed' };

const respond = (body: string, status = 200, url = source.url) => {
  const response = new Response(body, { status });
  Object.defineProperty(response, 'url', { value: url });
  return jest.spyOn(global, 'fetch').mockResolvedValue(response);
};

describe('HttpTechFeedReader', () => {
  afterEach(() => jest.restoreAllMocks());

  it('fetches the feed and names its items after the source', async () => {
    const fetchSpy = respond(atom);

    const items = await new HttpTechFeedReader().read(source);

    expect(fetchSpy.mock.calls[0][0]).toBe(source.url);
    expect(items.map((i) => `${i.source} ${i.title}`)).toEqual([
      'releases 0.89.0-rc.3',
      'releases v0.88.2 & friends',
      'releases v0.88.1',
    ]);
  });

  it('fails on an error status, a page that is not a feed, a redirect off https', async () => {
    respond('nope', 503);
    await expect(new HttpTechFeedReader().read(source)).rejects.toThrow(
      'feed responded 503',
    );

    respond('<html><body>Sign in</body></html>');
    await expect(new HttpTechFeedReader().read(source)).rejects.toThrow(
      'not an RSS or Atom feed',
    );

    respond(atom, 200, 'http://code.example.test/feed');
    await expect(new HttpTechFeedReader().read(source)).rejects.toThrow(
      'feed redirected off https',
    );
  });

  it('reads a huge feed only up to the cap and keeps its complete entries', async () => {
    const entry = (n: number) =>
      `<entry><id>e${n}</id><updated>2026-11-20T00:00:00Z</updated>` +
      `<link href="https://code.example.test/${n}"/><title>Release ${n}</title>` +
      `<content>${'x'.repeat(100_000)}</content></entry>`;
    const entries = Array.from({ length: 30 }, (_, n) => entry(n)).join('');
    respond(`<feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`);

    const items = await new HttpTechFeedReader().read(source);

    // 30 entries of 100 KB each: only those that fit in the cap come back
    expect(MAX_FEED_BYTES).toBe(1_500_000);
    expect(items.length).toBe(14);
    expect(items[0].title).toBe('Release 0');
  });
});
