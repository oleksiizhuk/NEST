import { Injectable } from '@nestjs/common';
import {
  FeedItem,
  FeedSource,
  ITechFeedReader,
} from '@application/tech-watch/tech-feed.interface';
import { parseFeed } from '@infrastructure/tech-watch/feed-parser';

const TIMEOUT_MS = 15_000;
// Feeds list the newest entries first and some carry whole posts (the React
// Native blog is close to 1 MB), so past the cap the rest is dropped rather
// than the feed refused: the parser keeps the complete entries
export const MAX_FEED_BYTES = 1_500_000;

// Reads at most `max` bytes of the body and stops the download there
const readCapped = async (response: Response, max: number): Promise<string> => {
  if (!response.body) return (await response.text()).slice(0, max);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = max - size;
    const chunk = value.byteLength > room ? value.subarray(0, room) : value;
    size += chunk.byteLength;
    text += decoder.decode(chunk, { stream: true });
    if (size >= max) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return text + decoder.decode();
};

@Injectable()
export class HttpTechFeedReader implements ITechFeedReader {
  async read(source: FeedSource): Promise<FeedItem[]> {
    const response = await fetch(source.url, {
      headers: {
        Accept:
          'application/atom+xml, application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
        // Some hosts refuse requests without one; nothing about us in it
        'User-Agent': 'tech-watch-feed-reader/1.0',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`feed responded ${response.status}`);
    }
    // A redirect must not take the read off https
    if (response.url && !response.url.startsWith('https://')) {
      throw new Error('feed redirected off https');
    }
    return parseFeed(source.name, await readCapped(response, MAX_FEED_BYTES));
  }
}
