import { PlaneIssueReader } from '@infrastructure/project-manager/plane-issue.reader';
import { assertSaneDates, json, unexpected } from './contract-helpers';
import { readFileSync } from 'fs';
import { join } from 'path';

const fixture = (name: string): any =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
const projects = fixture('plane-projects.json');
const states = fixture('plane-states.json');
const labels = fixture('plane-labels.json');
const members = fixture('plane-members.json');
const cycles = fixture('plane-cycles.json');
const cycleIssues = fixture('plane-cycle-issues.json');
const workItems = fixture('plane-work-items.json');

// Contract test: the whole Plane read on payloads shaped like the real API
// (ids instead of nested objects, a bare array of members with emails,
// cursor pages, cycle dates with a time, tickets imported from Jira with
// the original date in a description footer). A shape we did not expect
// must fail here, not on prod.

const NOW = new Date('2026-11-26T10:00:00Z');
const PROJECT = '11111111-1111-4111-8111-111111111111';
const ROOT = 'https://plane.example.com/api/v1/workspaces/acme';

const env = (values: Record<string, string>) =>
  ({ get: (k: string) => values[k] } as any);

const settings = {
  PM_TRACKER: 'plane',
  PLANE_BASE_URL: 'https://plane.example.com',
  PLANE_API_KEY: 'plane_api_secret',
  PLANE_WORKSPACE: 'acme',
  PM_PLANE_PROJECTS: 'ABC',
  PM_PLANE_NAMES: 'Grace=Grace Hopper',
  PM_RELEASE_VERSION: 'mvp2',
  PM_RELEASE_DATE: '2026-12-15',
};

const route = (extra: (path: string, url: URL) => unknown = () => undefined) =>
  jest.fn((raw: string) => {
    const url = new URL(raw);
    const path = raw.split('?')[0].replace(ROOT, '');
    const custom = extra(path, url);
    if (custom !== undefined) return json(custom);
    switch (path) {
      case '/projects/':
        return json(projects);
      case `/projects/${PROJECT}/states/`:
        return json(states);
      case `/projects/${PROJECT}/labels/`:
        return json(labels);
      case `/projects/${PROJECT}/members/`:
        return json(members);
      case `/projects/${PROJECT}/cycles/`:
        return json(cycles);
      case `/projects/${PROJECT}/cycles/c-12/cycle-issues/`:
        return json(cycleIssues);
      case `/projects/${PROJECT}/work-items/`:
        return json(
          url.searchParams.get('cursor') ? workItems.page2 : workItems.page1,
        );
      default:
        return unexpected(raw);
    }
  }) as any;

describe('Plane reader contract', () => {
  const realFetch = global.fetch;
  afterEach(() => (global.fetch = realFetch));

  it('reads a realistic project end to end with sane numbers and dates', async () => {
    global.fetch = route();
    const reader = new PlaneIssueReader(env(settings));
    expect(reader.isConfigured()).toBe(true);
    const result = await reader.fetch(NOW);
    const d = result.details as any;
    const lines = result.text.split('\n');
    const lineOf = (key: string) =>
      lines.find((l) => l.startsWith(`${key} | `));

    // What Plane can fill is filled; what needs per-ticket activity is null
    expect(d.flow).not.toBeNull();
    expect(d.hanging).not.toBeNull();
    expect(d.areas).not.toBeNull();
    expect(d.release.error).toBeUndefined();
    expect(d.stages).toBeNull();
    expect(d.sprints).toBeNull();
    assertSaneDates(d);
    // The list was not capped, so the numbers are kept for trends
    expect(result.metrics).toBeDefined();
    expect(result.text).toContain('## Computed metrics');

    // Both cursor pages were read; a cancelled ticket is not work
    expect(lineOf('ABC-6')).toBeDefined();
    expect(lineOf('ABC-5')).toBeUndefined();
    expect(result.text).toContain('## Open issues: 4');
    expect(result.text).toContain('## Done in the last 14 days: 1');

    // Type from a label, Plane's top priority, the creator as reporter,
    // the release label as the scope
    expect(lineOf('ABC-3')).toBe(
      'ABC-3 | Ready for Dev | Bug | Urgent | UNASSIGNED | by Grace Hopper | labels bug,be,mvp2 | fix mvp2 | created 11-25 | updated 11-25 | [Bug] Checkout / the total is rounded down | wrong on receipts',
    );
    // A sub-task: its parent's key, the second assignee, the old Jira key,
    // the running cycle, and the reporter and date from the import footer
    expect(lineOf('ABC-2')).toBe(
      'ABC-2 | READY FOR QA STAGE | Sub-task | High | Grace Hopper | by Mona Reporter | parent ABC-1 | also Ada Lovelace | was ABC-1036 | labels mobile | sprint Sprint 12, MVP | due 2026-11-20 | created 10-27 | updated 11-25 | Android tab bar overflows the screen',
    );
    // Open work is listed by state order, as on the board
    expect(
      lines
        .slice(lines.findIndex((l) => l.startsWith('## Open issues')))
        .filter((l) => /^ABC-\d+ \| /.test(l))
        .map((l) => l.split(' | ')[0])
        .slice(0, 4),
    ).toEqual(['ABC-6', 'ABC-3', 'ABC-1', 'ABC-2']);

    // People by full name (the alias applied), with the stage from the status
    expect(
      d.people['Grace Hopper'].open.find((i: any) => i.key === 'ABC-2'),
    ).toMatchObject({ stage: 'qa', statusSince: null });
    expect(JSON.stringify(d.people['Ada Lovelace'])).toContain('ABC-4');
    // The original Jira date, not the import day
    expect(d.hanging.items.find((i: any) => i.key === 'ABC-1').created).toBe(
      '2026-10-26T14:06:00.000Z',
    );
    // Without a footer the import day is all there is
    expect(d.hanging.items.find((i: any) => i.key === 'ABC-6').created).toBe(
      '2026-11-23T12:49:30.926470Z',
    );
    // Release = the tickets with that label, oldest first
    expect(d.release.issues.map((i: any) => i.key)).toEqual(['ABC-1', 'ABC-3']);
    expect(result.text).toContain(
      'Release scope: tickets with the label "mvp2".',
    );
    // The model is told how to read imported keys
    expect(result.text).toContain('4 of 5 tickets were imported from Jira');

    // The key travels in a header, never in a URL; emails never leave
    const calls = (global.fetch as jest.Mock).mock.calls;
    for (const [url, init] of calls) {
      expect(url).not.toContain('plane_api_secret');
      expect(init.headers['X-API-Key']).toBe('plane_api_secret');
      expect(init.method).toBe('GET');
    }
    expect(result.text + JSON.stringify(d)).not.toMatch(/example\.com|@/);
  });

  it('takes a cycle as the release scope', async () => {
    global.fetch = route();
    const result = await new PlaneIssueReader(
      env({ ...settings, PM_RELEASE_VERSION: 'sprint 12, mvp' }),
    ).fetch(NOW);
    const d = result.details as any;
    expect(d.release.issues.map((i: any) => i.key)).toEqual(['ABC-1', 'ABC-2']);
    expect(result.text).toContain('tickets in the cycle "sprint 12, mvp"');
  });

  it('reads cycle members that come back as plain work items', async () => {
    // Some versions answer cycle-issues with the work items themselves
    // instead of membership rows
    global.fetch = route((path) =>
      path === `/projects/${PROJECT}/cycles/c-12/cycle-issues/`
        ? { results: [{ id: 'w-2', sequence_id: 2 }], next_page_results: false }
        : undefined,
    );
    const result = await new PlaneIssueReader(
      env({ ...settings, PM_RELEASE_VERSION: 'Sprint 12, MVP' }),
    ).fetch(NOW);
    expect(
      (result.details as any).release.issues.map((i: any) => i.key),
    ).toEqual(['ABC-2']);
  });

  it('keeps the lists when the running cycle cannot be read', async () => {
    global.fetch = jest.fn((raw: string) =>
      raw.includes('/cycle-issues/')
        ? Promise.resolve({ ok: false, status: 404, headers: new Headers() })
        : route()(raw),
    ) as any;
    const result = await new PlaneIssueReader(env(settings)).fetch(NOW);
    expect(result.text).toContain('## Open issues: 4');
    expect(result.text).not.toContain('sprint Sprint 12');
  });

  it('says so when nothing is named like the release version', async () => {
    global.fetch = route((path) =>
      path === `/projects/${PROJECT}/modules/` ? { results: [] } : undefined,
    );
    const result = await new PlaneIssueReader(
      env({ ...settings, PM_RELEASE_VERSION: 'MVP 9' }),
    ).fetch(NOW);
    const d = result.details as any;
    expect(d.release).toMatchObject({
      issues: [],
      error: 'no label, cycle or module is named "MVP 9"',
    });
    expect(result.text).toContain('Release scope is not applied');
    // The lists are still read
    expect(result.text).toContain('## Open issues: 4');
    expect(d.releaseVersion).toBeNull();
  });

  it('fails the section when no project matches', async () => {
    global.fetch = route();
    await expect(
      new PlaneIssueReader(
        env({ ...settings, PM_PLANE_PROJECTS: 'ZZZ' }),
      ).fetch(NOW),
    ).rejects.toThrow('No Plane project matches PM_PLANE_PROJECTS');
  });
});
