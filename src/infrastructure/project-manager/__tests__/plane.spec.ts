import { PlaneClient } from '@infrastructure/project-manager/plane-client';
import {
  categoryOf,
  importedMeta,
  parseNames,
  personName,
  PlaneIssueReader,
  typeOf,
} from '@infrastructure/project-manager/plane-issue.reader';
import {
  trackerLinkBase,
  trackerOf,
  trackerProjects,
} from '@infrastructure/project-manager/tracker';
import { JiraIssueDetails } from '@infrastructure/project-manager/jira-issue-details';
import { JiraIndexReader } from '@infrastructure/project-manager/index-readers';
import { pmConfig } from '@infrastructure/project-manager/pm.config';
import { ConfigService } from '@nestjs/config';
import { PROJECT_SOURCES } from '@application/project-manager/project-source.interface';
import { ProjectManagerModule } from '@infrastructure/project-manager/project-manager.module';
import { JiraIssueReader } from '@infrastructure/project-manager/jira-issue.reader';

const env = (values: Record<string, string>) =>
  ({ get: (k: string) => values[k] } as any);

const reply = (
  status: number,
  data: unknown = {},
  headers: Record<string, string> = {},
) =>
  Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
    headers: new Headers(headers),
  });

describe('Plane mapping', () => {
  it('names a person by first and last name, never by email', () => {
    expect(
      personName({
        first_name: 'Ada',
        last_name: 'Lovelace',
        display_name: 'ada_l',
      }),
    ).toBe('Ada Lovelace');
    expect(personName({ first_name: '', display_name: 'sam_s' })).toBe('sam_s');
    expect(personName({ member: { first_name: 'Grace' } })).toBe('Grace');
    expect(personName({})).toBe('?');
  });

  it('renames people to the names the team settings use', () => {
    const names = parseNames(
      'Grace = Grace Hopper, broken, =x, sam_s=Sam Smith',
    );
    expect(names).toEqual({ grace: 'Grace Hopper', sam_s: 'Sam Smith' });
    expect(personName({ first_name: 'GRACE' }, names)).toBe('Grace Hopper');
  });

  it('maps state groups to categories and keeps cancelled apart', () => {
    expect(categoryOf('backlog')).toBe('new');
    expect(categoryOf('unstarted')).toBe('new');
    expect(categoryOf('started')).toBe('indeterminate');
    expect(categoryOf('completed')).toBe('done');
    expect(categoryOf('cancelled')).toBe('cancelled');
    expect(categoryOf(undefined)).toBe('new');
  });

  it('reads the type from a "type:" label, else from a bug label or prefix', () => {
    expect(typeOf(['mobile', 'type: sub-task'], 'x')).toBe('Sub-task');
    expect(typeOf(['Type:Story'], 'x')).toBe('Story');
    expect(typeOf(['bug'], 'x')).toBe('Bug');
    expect(typeOf([], ' [Bug] Crash')).toBe('Bug');
    expect(typeOf(['debugging'], 'Debug the build')).toBe('Task');
  });

  describe('import footer', () => {
    const item = (html: string | null, extra = {}) => ({
      id: 'w',
      sequence_id: 1,
      external_source: 'jira',
      created_at: '2026-11-23T12:00:00Z',
      description_html: html,
      ...extra,
    });
    const footer =
      '<p><strong>Imported from Jira</strong>: ABC-1 · Story<br/>Reporter: Mona Reporter · created 2026-10-26 14:06 · updated 2026-11-21 19:34</p>';

    it('takes the original date and reporter', () => {
      expect(importedMeta(item(`<p>Body</p>${footer}`))).toEqual({
        created: '2026-10-26T14:06:00.000Z',
        reporter: 'Mona Reporter',
      });
    });

    it('ignores a ticket that was not imported, or has no footer', () => {
      expect(importedMeta(item(footer, { external_source: null }))).toBeNull();
      expect(importedMeta(item('<p>Reporter: someone</p>'))).toBeNull();
      expect(importedMeta(item(null))).toBeNull();
    });

    it('does not believe a date on or after the import, or a broken one', () => {
      expect(
        importedMeta(item(footer.replace('2026-10-26', '2026-12-01'))),
      ).toBeNull();
      expect(
        importedMeta(item(footer.replace('2026-10-26', '2026-13-45'))),
      ).toBeNull();
    });
  });
});

describe('Plane client', () => {
  const realFetch = global.fetch;
  afterEach(() => (global.fetch = realFetch));
  const client = (wait = jest.fn(() => Promise.resolve())) => ({
    api: new PlaneClient('https://plane.example.com', 'key', 'acme', wait),
    wait,
  });

  it('is not configured without a key, a host or a workspace', () => {
    expect(
      new PlaneClient('https://p.example.com', '', 'acme').isConfigured(),
    ).toBe(false);
    expect(new PlaneClient('', 'k', 'acme').isConfigured()).toBe(false);
    expect(
      new PlaneClient('https://p.example.com', 'k', '').isConfigured(),
    ).toBe(false);
  });

  it('follows cursors and stops at the limit, saying it was cut', async () => {
    const pages: Record<string, unknown> = {
      '': { results: [1, 2], next_cursor: 'a', next_page_results: true },
      a: { results: [3, 4], next_cursor: 'b', next_page_results: true },
      b: { results: [5], next_cursor: 'c', next_page_results: false },
    };
    global.fetch = jest.fn((url: string) =>
      reply(200, pages[new URL(url).searchParams.get('cursor') ?? '']),
    ) as any;
    const { api } = client();
    expect(await api.list('x/')).toEqual({
      items: [1, 2, 3, 4, 5],
      capped: false,
    });
    expect(await api.list('x/', {}, 3)).toEqual({
      items: [1, 2, 3],
      capped: true,
    });
  });

  it('does not loop on a page that repeats its cursor', async () => {
    global.fetch = jest.fn(() =>
      reply(200, { results: [1], next_cursor: 'a', next_page_results: true }),
    ) as any;
    const { api } = client();
    expect((await api.list('x/')).items).toEqual([1, 1]);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('waits once for a rate limit that resets soon', async () => {
    const soon = String(Math.floor(Date.now() / 1000) + 2);
    global.fetch = jest
      .fn()
      .mockReturnValueOnce(reply(429, {}, { 'X-RateLimit-Reset': soon }))
      .mockReturnValueOnce(reply(200, { ok: true })) as any;
    const { api, wait } = client();
    expect(await api.get('x/')).toEqual({ ok: true });
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it('gives up on a rate limit that resets too late, or twice in a row', async () => {
    const late = String(Math.floor(Date.now() / 1000) + 50);
    global.fetch = jest.fn(() =>
      reply(429, {}, { 'X-RateLimit-Reset': late }),
    ) as any;
    const first = client();
    await expect(first.api.get('x/')).rejects.toThrow('rate limit reached');
    expect(first.wait).not.toHaveBeenCalled();

    const soon = String(Math.floor(Date.now() / 1000) + 1);
    global.fetch = jest.fn(() =>
      reply(429, {}, { 'X-RateLimit-Reset': soon }),
    ) as any;
    await expect(client().api.get('x/')).rejects.toThrow('responded 429');
  });

  it('reports a failure by host and status only', async () => {
    global.fetch = jest.fn(() => reply(401, { detail: 'secret' })) as any;
    await expect(client().api.get('x/')).rejects.toThrow(
      'plane.example.com responded 401',
    );
  });
});

describe('tracker switch', () => {
  const plane = {
    PM_TRACKER: ' Plane ',
    PLANE_BASE_URL: 'https://plane.example.com/some/path',
    PLANE_API_KEY: 'k',
    PLANE_WORKSPACE: 'acme',
    PM_PLANE_PROJECTS: 'abc, xyz',
    JIRA_BASE_URL: 'https://example.atlassian.net',
    JIRA_EMAIL: 'a@b.c',
    JIRA_API_TOKEN: 't',
    PM_JIRA_PROJECTS: 'OLD',
    PM_JIRA_BOARD_ID: '3',
  };
  const jira = { ...plane, PM_TRACKER: '' };

  it('reads Jira unless Plane is asked for', () => {
    expect(trackerOf(env({}))).toBe('jira');
    expect(trackerOf(env({ PM_TRACKER: 'github' }))).toBe('jira');
    expect(trackerOf(env(plane))).toBe('plane');
  });

  it('links tickets to the tracker in use', () => {
    expect(trackerLinkBase(env(plane))).toBe('https://plane.example.com/acme');
    expect(trackerProjects(env(plane))).toEqual(['ABC', 'XYZ']);
    expect(trackerLinkBase(env(jira))).toBe('https://example.atlassian.net');
    expect(trackerProjects(env(jira))).toEqual(['OLD']);
    expect(pmConfig(env(plane)).jiraUrl).toBe('https://plane.example.com/acme');
  });

  it('has no link without https or with a malformed workspace', () => {
    expect(
      trackerLinkBase(env({ ...plane, PLANE_BASE_URL: 'http://plane.local' })),
    ).toBeNull();
    expect(
      trackerLinkBase(env({ ...plane, PLANE_WORKSPACE: 'a/../b' })),
    ).toBeNull();
  });

  it('switches the Jira ticket readers off under Plane', () => {
    expect(new JiraIssueDetails(env(jira)).isConfigured()).toBe(true);
    expect(new JiraIssueDetails(env(jira)).sprintConfigured()).toBe(true);
    expect(new JiraIndexReader(env(jira)).isConfigured()).toBe(true);
    // The same key can be another ticket in the old tracker
    expect(new JiraIssueDetails(env(plane)).isConfigured()).toBe(false);
    expect(new JiraIssueDetails(env(plane)).sprintConfigured()).toBe(false);
    expect(new JiraIndexReader(env(plane)).isConfigured()).toBe(false);
  });

  it('is wired in the module: one tracker fills the issues section', () => {
    const providers = Reflect.getMetadata(
      'providers',
      ProjectManagerModule,
    ) as any[];
    // Both readers are providers, so the factory's injections resolve
    expect(providers).toContain(PlaneIssueReader);
    expect(providers).toContain(JiraIssueReader);
    const sources = providers.find((p) => p?.provide === PROJECT_SOURCES);
    const build = (values: Record<string, string>) =>
      sources.useFactory(
        ...sources.inject.map((token: unknown) =>
          token === ConfigService ? env(values) : { token },
        ),
      ) as Array<{ token: unknown }>;
    expect(build(plane)[0].token).toBe(PlaneIssueReader);
    expect(build(jira)[0].token).toBe(JiraIssueReader);
    expect(build(plane)).toHaveLength(4);
    expect(build(plane).filter((s) => s.token === JiraIssueReader)).toEqual([]);
  });

  it('needs credentials and a project to be configured', () => {
    expect(new PlaneIssueReader(env(plane)).isConfigured()).toBe(true);
    expect(
      new PlaneIssueReader(env({ ...plane, PLANE_API_KEY: '' })).isConfigured(),
    ).toBe(false);
    expect(
      new PlaneIssueReader(
        env({ ...plane, PM_PLANE_PROJECTS: '' }),
      ).isConfigured(),
    ).toBe(false);
  });
});
