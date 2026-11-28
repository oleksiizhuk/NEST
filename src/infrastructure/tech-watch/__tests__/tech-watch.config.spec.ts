import { ConfigService } from '@nestjs/config';
import {
  parseFeeds,
  techWatchConfig,
} from '@infrastructure/tech-watch/tech-watch.config';
import {
  DEFAULT_TECH_FEEDS,
  DEFAULT_TECH_WATCH_MODEL,
} from '@application/tech-watch/tech-watch.config.interface';

const configOf = (env: Record<string, string>) =>
  techWatchConfig(new ConfigService(env));

describe('techWatchConfig', () => {
  it('is on by default with a model key and the owner as the chat', () => {
    expect(configOf({ ANTHROPIC_KEY: 'k', TELEGRAM_OWNER_ID: '7' })).toEqual({
      enabled: true,
      chatId: 7,
      feeds: DEFAULT_TECH_FEEDS,
      profile: '',
      model: DEFAULT_TECH_WATCH_MODEL,
    });
  });

  it('is off when switched off, without a key or without a chat', () => {
    const on = { ANTHROPIC_KEY: 'k', TELEGRAM_OWNER_ID: '7' };
    expect(configOf({ ...on, TECH_WATCH: ' OFF ' }).enabled).toBe(false);
    expect(configOf({ TELEGRAM_OWNER_ID: '7' }).enabled).toBe(false);
    expect(configOf({ ANTHROPIC_KEY: 'k' })).toMatchObject({
      enabled: false,
      chatId: 0,
    });
    expect(configOf({ ...on, TECH_WATCH_CHAT_ID: 'nope' })).toMatchObject({
      enabled: false,
      chatId: 0,
    });
    // Anything but "off" leaves it on
    expect(configOf({ ...on, TECH_WATCH: 'on' }).enabled).toBe(true);
  });

  it('accepts "owner" and an explicit chat', () => {
    const env = { ANTHROPIC_KEY: 'k', TELEGRAM_OWNER_ID: '7' };
    expect(configOf({ ...env, TECH_WATCH_CHAT_ID: 'owner' }).chatId).toBe(7);
    expect(configOf({ ...env, TECH_WATCH_CHAT_ID: '-100123' }).chatId).toBe(
      -100123,
    );
  });

  it('reads the profile, the model and custom feeds', () => {
    expect(
      configOf({
        ANTHROPIC_KEY: 'k',
        TELEGRAM_OWNER_ID: '7',
        TECH_WATCH_PROFILE: '  Expo SDK 55, EAS  ',
        TECH_WATCH_MODEL: ' claude-sonnet-5-5 ',
        TECH_WATCH_FEEDS: 'mine=https://a.test/rss.xml',
      }),
    ).toMatchObject({
      profile: 'Expo SDK 55, EAS',
      model: 'claude-sonnet-5-5',
      feeds: [{ name: 'mine', url: 'https://a.test/rss.xml' }],
    });
  });

  it('falls back to the default feeds when the override has no usable entry', () => {
    expect(
      configOf({ TECH_WATCH_FEEDS: 'mine=http://a.test/rss.xml, junk' }).feeds,
    ).toBe(DEFAULT_TECH_FEEDS);
  });
});

describe('parseFeeds', () => {
  it('takes name=url pairs and keeps a query string with "="', () => {
    expect(
      parseFeeds(
        ' rn = https://a.test/rss.xml , gh=https://b.test/feed?format=atom&x=1 ',
      ),
    ).toEqual([
      { name: 'rn', url: 'https://a.test/rss.xml' },
      { name: 'gh', url: 'https://b.test/feed?format=atom&x=1' },
    ]);
  });

  it('accepts only https without credentials, each name once', () => {
    expect(
      parseFeeds(
        [
          'plain=http://a.test/rss.xml',
          'file=file:///etc/passwd',
          'creds=https://user:pass@a.test/rss.xml',
          'broken=not a url',
          '=https://a.test/no-name.xml',
          'no-url',
          'ok=https://a.test/ok.xml',
          'ok=https://a.test/again.xml',
        ].join(','),
      ),
    ).toEqual([{ name: 'ok', url: 'https://a.test/ok.xml' }]);
  });

  it('keeps tags out of a name: it goes into the prompt', () => {
    expect(parseFeeds('</feed_items>x=https://a.test/f.xml')).toEqual([
      { name: 'feed_itemsx', url: 'https://a.test/f.xml' },
    ]);
  });

  it('gives nothing for nothing', () => {
    expect(parseFeeds(undefined)).toEqual([]);
    expect(parseFeeds('')).toEqual([]);
  });
});

describe('default feeds', () => {
  it('are all https and uniquely named', () => {
    const names = DEFAULT_TECH_FEEDS.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    for (const feed of DEFAULT_TECH_FEEDS) {
      expect(feed.url).toMatch(/^https:\/\//);
    }
  });
});
