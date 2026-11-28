import { ConfigService } from '@nestjs/config';
import { FeedSource } from '@application/tech-watch/tech-feed.interface';
import {
  DEFAULT_TECH_FEEDS,
  DEFAULT_TECH_WATCH_MODEL,
  ITechWatchConfig,
} from '@application/tech-watch/tech-watch.config.interface';

const NAME_MAX = 40;
const MAX_FEEDS = 20;
const PROFILE_MAX = 4000;

// "name=url,name=url". Only https without credentials: the name goes into
// the prompt and the run's result, the URL is fetched from our server.
export const parseFeeds = (value?: string): FeedSource[] => {
  const feeds: FeedSource[] = [];
  for (const entry of (value ?? '').split(',')) {
    const at = entry.indexOf('=');
    if (at < 1) continue;
    const name = entry
      .slice(0, at)
      .trim()
      .replace(/[^\p{L}\p{N} ._-]+/gu, '')
      .slice(0, NAME_MAX);
    let url: URL;
    try {
      url = new URL(entry.slice(at + 1).trim());
    } catch {
      continue;
    }
    if (!name || url.protocol !== 'https:' || url.username || url.password) {
      continue;
    }
    if (feeds.some((feed) => feed.name === name)) continue;
    feeds.push({ name, url: url.toString() });
  }
  return feeds.slice(0, MAX_FEEDS);
};

// The profile and any custom feeds are personal, so they live in env only
export const techWatchConfig = (config: ConfigService): ITechWatchConfig => {
  const owner = config.get<string>('TELEGRAM_OWNER_ID');
  const wanted = config.get<string>('TECH_WATCH_CHAT_ID')?.trim();
  // "owner" as in the PM chat lists
  const chat = Number(!wanted || wanted === 'owner' ? owner : wanted);
  const chatId = Number.isFinite(chat) ? chat : 0;
  const off = config.get<string>('TECH_WATCH')?.trim().toLowerCase() === 'off';
  const feeds = parseFeeds(config.get<string>('TECH_WATCH_FEEDS'));
  return {
    // On by default once there is a model key and someone to write to
    enabled:
      !off && chatId !== 0 && !!config.get<string>('ANTHROPIC_KEY')?.trim(),
    chatId,
    // An override with no usable entry falls back to the defaults
    feeds: feeds.length ? feeds : DEFAULT_TECH_FEEDS,
    profile: (config.get<string>('TECH_WATCH_PROFILE') ?? '')
      .trim()
      .slice(0, PROFILE_MAX),
    model:
      config.get<string>('TECH_WATCH_MODEL')?.trim() ||
      DEFAULT_TECH_WATCH_MODEL,
  };
};
