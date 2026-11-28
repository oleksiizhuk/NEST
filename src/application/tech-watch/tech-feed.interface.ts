export const TECH_FEED_READER = 'TECH_FEED_READER';

// A public RSS or Atom feed, named so the model can tell sources apart
export interface FeedSource {
  name: string;
  url: string;
}

// One post or release from a feed. All text comes from the web: plain text,
// but untrusted
export interface FeedItem {
  source: string;
  // The feed's own id of the entry (guid / atom id), else its link
  id: string;
  title: string;
  url: string;
  // ISO date; null when the feed gives none that can be parsed
  publishedAt: string | null;
  summary: string;
}

export interface ITechFeedReader {
  // The feed's entries, newest first as the feed lists them
  read(source: FeedSource): Promise<FeedItem[]>;
}
