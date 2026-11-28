import { FeedSource } from '@application/tech-watch/tech-feed.interface';

export const TECH_WATCH_CONFIG = 'TECH_WATCH_CONFIG';

export interface ITechWatchConfig {
  // False when switched off, or when there is no model key or no chat
  enabled: boolean;
  // Telegram chat the tip goes to; 0 = none
  chatId: number;
  feeds: FeedSource[];
  // The reader's stack, private, from env only; empty = generic
  profile: string;
  model: string;
}

export const DEFAULT_TECH_WATCH_MODEL = 'claude-opus-5-5';

// Official feeds only, each checked to answer with a real feed. Anthropic's
// own news and API release notes publish no feed, so Claude is covered by
// the Claude articles feed and the release feeds of its tools.
export const DEFAULT_TECH_FEEDS: FeedSource[] = [
  { name: 'react-native-blog', url: 'https://reactnative.dev/blog/rss.xml' },
  { name: 'expo-changelog', url: 'https://expo.dev/changelog/rss.xml' },
  { name: 'expo-blog', url: 'https://expo.dev/blog/rss.xml' },
  { name: 'react-blog', url: 'https://react.dev/rss.xml' },
  {
    // facebook/react-native redirects here
    name: 'react-native-releases',
    url: 'https://github.com/react/react-native/releases.atom',
  },
  {
    name: 'expo-releases',
    url: 'https://github.com/expo/expo/releases.atom',
  },
  {
    name: 'claude-code-releases',
    url: 'https://github.com/anthropics/claude-code/releases.atom',
  },
  {
    name: 'anthropic-sdk-typescript-releases',
    url: 'https://github.com/anthropics/anthropic-sdk-typescript/releases.atom',
  },
  {
    name: 'claude-articles',
    url: 'https://claude.com/resources/articles/rss.xml',
  },
];
