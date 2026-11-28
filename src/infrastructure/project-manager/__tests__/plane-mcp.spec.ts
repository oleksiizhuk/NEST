import {
  isReadOnlyCall,
  listAll,
  PlaneMcpClient,
  planeMcpSettings,
} from '@infrastructure/project-manager/plane-mcp.client';
import { PlanePersonFeed } from '@infrastructure/project-manager/plane-person-feed';
import { PlaneIssueDetails } from '@infrastructure/project-manager/plane-issue-details';
import {
  mentionedIds,
  planeHtmlToText,
} from '@infrastructure/project-manager/plane-text';
import { verdictsOf } from '@application/project-manager/qa-returns';
import { PmToolbox } from '@application/project-manager/tools/pm-toolbox';

const env = (values: Record<string, string>) =>
  ({ get: (k: string) => values[k] } as any);

const PLANE = {
  PM_TRACKER: 'plane',
  PLANE_BASE_URL: 'https://plane.example.org',
  PLANE_API_KEY: 'plane_api_test',
  PLANE_WORKSPACE: 'acme',
  PM_PLANE_PROJECTS: 'ABC',
};

// Ids shaped like Plane's
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROJECT = id(1);
const MAX = id(11);
const QUINN = id(12);
const LENA = id(13);
const S = {
  backlog: id(21),
  dev: id(22),
  ready: id(23),
  qa: id(24),
  failed: id(25),
  tested: id(26),
};
const MINE = id(31);
const THEIRS = id(32);
const OLD = id(33);

const page = (results: unknown[], next = false, cursor = '100:1:0') => ({
  result: {
    results,
    next_cursor: cursor,
    next_page_results: next,
    total_count: results.length,
  },
});

const activity = (
  n: number,
  at: string,
  from: [string, string],
  to: [string, string],
  actor: string,
) => ({
  id: id(100 + n),
  created_at: at,
  verb: 'updated',
  field: 'state',
  old_value: from[0],
  new_value: to[0],
  old_identifier: from[1],
  new_identifier: to[1],
  actor,
});

// A small Plane behind the MCP server: answers shaped like the real ones
// (a "result" envelope with pages; members as a bare array)
const server = (over: Record<string, (args: any) => unknown> = {}) => {
  const calls: Array<{ name: string; args: any }> = [];
  const answers: Record<string, (args: any) => unknown> = {
    'project list': () =>
      page([
        { id: PROJECT, identifier: 'ABC', name: 'Acme' },
        { id: id(2), identifier: 'ZZZ', name: 'Other' },
      ]),
    'state list': () =>
      page([
        { id: S.backlog, name: 'Backlog', group: 'backlog' },
        { id: S.dev, name: 'DEV', group: 'started' },
        { id: S.ready, name: 'READY FOR QA STAGE', group: 'started' },
        { id: S.qa, name: 'QA In Progress', group: 'started' },
        { id: S.failed, name: 'QA Failed', group: 'started' },
        { id: S.tested, name: 'Tested On Stage', group: 'completed' },
      ]),
    'label list': () => page([{ id: id(41), name: 'type: bug' }]),
    'member list_project': () => [
      { id: MAX, first_name: 'Max', last_name: 'Brenner', email: 'm@x.io' },
      { id: QUINN, first_name: 'Quinn', last_name: 'Tester', email: 'q@x.io' },
      { id: LENA, first_name: 'Lena', last_name: '', display_name: 'Lena' },
    ],
    'workitem list': () =>
      page([
        {
          id: THEIRS,
          sequence_id: 9,
          name: 'Backend: narrow the filter answer',
          state: S.dev,
          assignees: [LENA],
          created_by: LENA,
          updated_at: '2026-11-27T11:00:00.000000Z',
        },
        {
          id: MINE,
          sequence_id: 144,
          name: '[Bug] Filter keeps a stale pick',
          state: S.failed,
          assignees: [MAX],
          created_by: QUINN,
          updated_at: '2026-11-27T10:03:26.153745Z',
        },
        {
          id: OLD,
          sequence_id: 3,
          name: 'Someone else, long ago',
          state: S.backlog,
          assignees: [LENA],
          created_by: LENA,
          updated_at: '2026-11-10T09:00:00.000000Z',
        },
      ]),
    'workitem_activity list': () =>
      page([
        {
          id: id(100),
          created_at: '2026-11-24T11:19:20Z',
          verb: 'created',
          field: null,
          actor: QUINN,
        },
        activity(
          1,
          '2026-11-24T16:01:56Z',
          ['Backlog', S.backlog],
          ['DEV', S.dev],
          MAX,
        ),
        activity(
          2,
          '2026-11-27T09:00:34Z',
          ['DEV', S.dev],
          ['READY FOR QA STAGE', S.ready],
          MAX,
        ),
        activity(
          3,
          '2026-11-27T09:48:51Z',
          ['READY FOR QA STAGE', S.ready],
          ['QA In Progress', S.qa],
          QUINN,
        ),
        activity(
          4,
          '2026-11-27T10:03:26Z',
          ['QA In Progress', S.qa],
          ['QA Failed', S.failed],
          QUINN,
        ),
      ]),
    'workitem_comment list': (args) =>
      args.workitem_id === MINE
        ? page([
            {
              id: id(202),
              created_at: '2026-11-27T10:03:21Z',
              comment_html: `<p><strong>QA retest — 27 Nov · staging · FAILED</strong></p><ol><li><p>✅ The pick returns to All brands (3/3).</p></li><li><p>❌ Under Footwear &amp; Shoes the SA tile is still listed.</p></li></ol><p>@[${MAX}] expected per the spec, see <a href="https://plane.example.org/acme/browse/ABC-9/">ABC-9</a></p>`,
              actor: QUINN,
              created_by: QUINN,
            },
            {
              id: id(201),
              created_at: '2026-11-27T09:01:28Z',
              comment_html: '<p>In build 91, ready for a retest.</p>',
              actor: MAX,
              created_by: MAX,
            },
          ])
        : page([
            {
              id: id(203),
              created_at: '2026-11-27T11:00:00Z',
              comment_html: `<p>@[${MAX}] the answer is on dev now</p>`,
              actor: LENA,
            },
          ]),
    'workitem_link list': () =>
      page([{ url: 'https://example.org/pr/1', title: 'PR' }]),
    'workitem retrieve_by_identifier': () => ({
      result: {
        id: MINE,
        sequence_id: 144,
        name: '[Bug] Filter keeps a stale pick',
        description_html:
          '<h3>Steps</h3><ol><li><p>Pick a brand</p></li></ol><p><strong>Expected</strong> All brands</p>',
        priority: 'medium',
        state: S.failed,
        assignees: [MAX],
        labels: [id(41)],
        created_by: QUINN,
        created_at: '2026-11-24T11:19:20.664634Z',
        updated_at: '2026-11-27T10:03:26.153745Z',
        project: PROJECT,
        external_source: 'jira',
        external_id: 'ABC-802',
      },
    }),
    'workitem search': () => ({
      result: {
        issues: [
          {
            name: 'Filter keeps a stale pick',
            sequence_id: 144,
            project__identifier: 'ABC',
          },
          {
            name: 'Another project',
            sequence_id: 1,
            project__identifier: 'ZZZ',
          },
        ],
      },
    }),
    ...over,
  };
  const closed = { count: 0 };
  const connect = jest.fn(async () => ({
    callTool: async ({
      name,
      arguments: args,
    }: {
      name: string;
      arguments: any;
    }) => {
      calls.push({ name, args });
      const answer = answers[`${name} ${args.action}`];
      if (!answer)
        return {
          isError: true,
          content: [
            { type: 'text', text: `Error calling tool '${name}': HTTP 404` },
          ],
        };
      const data = answer(args);
      return typeof data === 'string'
        ? { content: [{ type: 'text', text: data }] }
        : { content: [{ type: 'text', text: JSON.stringify(data) }] };
    },
    close: async () => {
      closed.count += 1;
    },
  }));
  return { connect, calls, closed };
};

const SETTINGS = {
  url: 'https://plane.example.org/mcp',
  apiKey: 'plane_api_test',
  workspace: 'acme',
};

describe('Plane MCP client (read-only)', () => {
  it('lets only read actions through', () => {
    expect(isReadOnlyCall('workitem', 'retrieve_by_identifier')).toBe(true);
    expect(isReadOnlyCall('workitem_comment', 'list')).toBe(true);
    for (const [tool, action] of [
      ['workitem', 'create'],
      ['workitem', 'update'],
      ['workitem', 'delete'],
      ['workitem', 'archive'],
      ['workitem', 'manage_assignee'],
      ['workitem_comment', 'create'],
      ['workitem_comment', 'delete'],
      ['state', 'update'],
      ['project', 'delete'],
      ['project', 'update_features'],
      ['workitem_relation', 'list'],
      ['page', 'list'],
      ['workitem', undefined],
    ] as const)
      expect(isReadOnlyCall(tool, action)).toBe(false);
  });

  it('never sends a write to the server, whatever the caller asks', async () => {
    const { connect, calls, closed } = server();
    const client = new PlaneMcpClient(SETTINGS, connect);
    await expect(
      client.session((mcp) =>
        mcp.call('workitem_comment', {
          action: 'create',
          project_id: PROJECT,
          workitem_id: MINE,
          comment_html: '<p>hi</p>',
        }),
      ),
    ).rejects.toThrow('not a read-only call');
    expect(calls).toEqual([]);
    // The connection is closed even when the work fails
    expect(closed.count).toBe(1);
  });

  it('sends the key as a bearer with the workspace, and unwraps answers', async () => {
    const { connect, closed } = server();
    const client = new PlaneMcpClient(SETTINGS, connect);
    const result = await client.session(async (mcp) => ({
      members: await mcp.call<unknown[]>('member', {
        action: 'list_project',
        project_id: PROJECT,
      }),
      projects: await listAll<{ identifier: string }>(mcp, 'project', {
        action: 'list',
      }),
      calls: mcp.calls,
    }));
    expect(connect).toHaveBeenCalledWith('https://plane.example.org/mcp', {
      Authorization: 'Bearer plane_api_test',
      'X-Workspace-slug': 'acme',
    });
    expect(result.members).toHaveLength(3);
    expect(result.projects.map((p) => p.identifier)).toEqual(['ABC', 'ZZZ']);
    expect(closed.count).toBe(1);
  });

  it('reads every page of a list', async () => {
    let n = 0;
    const { connect, calls } = server({
      'state list': (args) =>
        ++n === 1
          ? page([{ id: 'a' }], true, 'c2')
          : (expect(args.cursor).toBe('c2'), page([{ id: 'b' }])),
    });
    const rows = await new PlaneMcpClient(SETTINGS, connect).session((mcp) =>
      listAll<{ id: string }>(mcp, 'state', { action: 'list' }),
    );
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(calls).toHaveLength(2);
  });

  it('turns a tool error and an unreadable answer into errors', async () => {
    const { connect } = server({ 'label list': () => 'not json' });
    const client = new PlaneMcpClient(SETTINGS, connect);
    await expect(
      client.session((mcp) => mcp.call('cycle', { action: 'list' })),
    ).rejects.toThrow('Plane MCP cycle: Error calling tool');
    await expect(
      client.session((mcp) => mcp.call('label', { action: 'list' })),
    ).rejects.toThrow('unreadable answer');
  });

  it('names only the host when the server cannot be reached', async () => {
    const client = new PlaneMcpClient(SETTINGS, async () => {
      throw new Error('fetch failed');
    });
    const error = await client
      .session(async () => 1)
      .catch((e: Error) => e.message);
    expect(error).toBe('plane.example.org MCP did not connect (fetch failed)');
    expect(error).not.toContain('plane_api_test');
  });

  it('builds the address from the Plane origin; only https', () => {
    expect(planeMcpSettings(env(PLANE))).toEqual(SETTINGS);
    expect(
      planeMcpSettings(
        env({ ...PLANE, PLANE_MCP_URL: 'https://mcp.example.org/http/mcp' }),
      ).url,
    ).toBe('https://mcp.example.org/http/mcp');
    expect(
      planeMcpSettings(
        env({ ...PLANE, PLANE_MCP_URL: 'http://mcp.example.org/mcp' }),
      ).url,
    ).toBe('');
    expect(
      new PlaneMcpClient(planeMcpSettings(env({})), jest.fn()).isConfigured(),
    ).toBe(false);
  });
});

describe('Plane text', () => {
  it('keeps list marks, names mentions and shrinks ticket links', () => {
    const people = new Map([[MAX, 'Max Brenner']]);
    const html = `<p><strong>FAILED</strong></p><ol><li><p>✅ one</p></li><li><p>❌ two &amp; three</p></li></ol><p>@[${MAX}] see <a href="https://plane.example.org/acme/browse/ABC-9/">ABC-9</a> and <a href="https://example.org/x">the doc</a><br>next line</p>`;
    expect(planeHtmlToText(html, 500, people)).toBe(
      'FAILED\n- ✅ one\n- ❌ two & three\n@Max Brenner see ABC-9 and the doc (https://example.org/x)\nnext line',
    );
    expect(mentionedIds(html)).toEqual([MAX]);
    expect(
      mentionedIds(
        `<mention-component entity_identifier="${MAX}" entity_name="user_mention"></mention-component>`,
      ),
    ).toEqual([MAX]);
    expect(planeHtmlToText(null, 10)).toBe('');
    expect(planeHtmlToText('<p>abcdefghijkl</p>', 5)).toBe('abcd…');
  });
});

const feedWith = (
  srv: ReturnType<typeof server>,
  values: Record<string, string> = PLANE,
) => {
  const feed = new PlanePersonFeed(env(values));
  (feed as any).client = new PlaneMcpClient(SETTINGS, srv.connect);
  return feed;
};

describe('Plane person feed', () => {
  const since = new Date('2026-11-27T08:00:00Z');
  const options = { budget: 40, othersSince: new Date('2026-11-26T00:00:00Z') };

  it('reads their changed ticket in full and a mention on someone else’s', async () => {
    const srv = server();
    const read = await feedWith(srv).read('Max Brenner', since, options);
    expect(read.more).toBe(false);
    // Oldest change first; the ticket from 10 Nov is before the cursor
    expect(read.trails.map((t) => t.key)).toEqual(['ABC-144', 'ABC-9']);
    expect(read.cursor).toBe('2026-11-27T11:00:00.000000Z');
    const [mine, theirs] = read.trails;
    expect(mine).toMatchObject({
      title: '[Bug] Filter keeps a stale pick',
      status: 'QA Failed',
      assigned: true,
      created: false,
    });
    expect(mine.moves.map((m) => [m.from, m.to, m.by, m.byPerson])).toEqual([
      ['Backlog', 'DEV', 'Max Brenner', true],
      ['DEV', 'READY FOR QA STAGE', 'Max Brenner', true],
      ['READY FOR QA STAGE', 'QA In Progress', 'Quinn Tester', false],
      ['QA In Progress', 'QA Failed', 'Quinn Tester', false],
    ]);
    expect(mine.moves.map((m) => m.toStage)).toEqual([
      'dev',
      'qa',
      'qa',
      'dev',
    ]);
    expect(
      mine.comments.map((c) => [c.by, c.byPerson, c.mentionsPerson]),
    ).toEqual([
      ['Max Brenner', true, false],
      ['Quinn Tester', false, true],
    ]);
    expect(mine.comments[1].text).toContain('- ❌ Under Footwear & Shoes');
    expect(mine.comments[1].text).toContain('@Max Brenner expected');
    // The whole chain: a return with QA's note, straight from the trail
    expect(verdictsOf(mine)).toEqual([
      expect.objectContaining({
        result: 'failed',
        by: 'Quinn Tester',
        attempt: 1,
        sentAt: '2026-11-27T09:00:34Z',
        reason: expect.stringContaining('SA tile is still listed'),
      }),
    ]);
    // Someone else's ticket: comments only
    expect(theirs).toMatchObject({
      assigned: false,
      created: false,
      moves: [],
    });
    expect(theirs.comments[0]).toMatchObject({
      by: 'Lena',
      mentionsPerson: true,
    });
    expect(
      srv.calls
        .filter((c) => c.name === 'workitem_activity')
        .map((c) => c.args.workitem_id),
    ).toEqual([MINE]);
    // Only reads ever reach the server
    expect(srv.calls.every((c) => isReadOnlyCall(c.name, c.args.action))).toBe(
      true,
    );
  });

  it('stops at the budget and says where to continue', async () => {
    const srv = server();
    const read = await feedWith(srv).read('Max Brenner', since, {
      ...options,
      budget: 2,
    });
    expect(read.trails.map((t) => t.key)).toEqual(['ABC-144']);
    expect(read.more).toBe(true);
    expect(read.cursor).toBe('2026-11-27T10:03:26.153745Z');
  });

  it('skips someone else’s ticket that changed before the news window', async () => {
    const srv = server();
    const read = await feedWith(srv).read('Max Brenner', since, {
      budget: 40,
      othersSince: new Date('2026-11-27T12:00:00Z'),
    });
    expect(read.trails.map((t) => t.key)).toEqual(['ABC-144']);
  });

  it('stops paging the ticket list once it reaches the cursor', async () => {
    let pages = 0;
    const srv = server({
      'workitem list': () => {
        pages += 1;
        return page(
          [
            {
              id: OLD,
              sequence_id: 3,
              name: 'old',
              state: S.backlog,
              assignees: [MAX],
              created_by: MAX,
              updated_at: '2026-11-10T09:00:00Z',
            },
          ],
          true,
          `c${pages}`,
        );
      },
    });
    const read = await feedWith(srv).read('Max Brenner', since, options);
    expect(pages).toBe(1);
    expect(read).toEqual({
      trails: [],
      cursor: since.toISOString(),
      more: false,
    });
  });

  it('says so when nobody in the project has that name', async () => {
    await expect(
      feedWith(server()).read('Maks Brener', since, options),
    ).rejects.toThrow('No member of the Plane project is named "Maks Brener"');
  });

  it('follows PM_PLANE_NAMES and PM_STATUS_MAP', async () => {
    const srv = server();
    const read = await feedWith(srv, {
      ...PLANE,
      PM_PLANE_NAMES: 'Max Brenner=Maxim B.',
      PM_STATUS_MAP: 'DEV=review',
    }).read('Maxim B.', since, options);
    expect(read.trails[0].moves[0]).toMatchObject({
      by: 'Maxim B.',
      toStage: 'review',
    });
  });

  it('is off under Jira or without the connection', () => {
    expect(new PlanePersonFeed(env(PLANE)).isConfigured()).toBe(true);
    expect(
      new PlanePersonFeed(env({ ...PLANE, PM_TRACKER: 'jira' })).isConfigured(),
    ).toBe(false);
    expect(
      new PlanePersonFeed(env({ ...PLANE, PLANE_API_KEY: '' })).isConfigured(),
    ).toBe(false);
  });
});

const detailsWith = (srv: ReturnType<typeof server>) => {
  const details = new PlaneIssueDetails(env(PLANE));
  (details as any).client = new PlaneMcpClient(SETTINGS, srv.connect);
  return details;
};

describe('Plane ticket tools', () => {
  it('renders one ticket: fields, description, history, comments, links', async () => {
    const srv = server();
    const text = await detailsWith(srv).getIssue('abc-144');
    expect(text).toContain(
      'ABC-144 — [Bug] Filter keeps a stale pick (Jira key before the import: ABC-802)',
    );
    expect(text).toContain(
      'Status: QA Failed | Priority: medium | Assignee: Max Brenner | Reporter: Quinn Tester | Labels: type: bug | Created: 2026-11-24 11:19',
    );
    expect(text).toContain(
      'Link: https://plane.example.org/acme/browse/ABC-144',
    );
    expect(text).toContain(
      '## Description\nSteps\n- Pick a brand\nExpected All brands',
    );
    expect(text).toContain(
      '2026-11-27 10:03 QA In Progress → QA Failed (Quinn Tester)',
    );
    expect(text).toContain('[2026-11-27 10:03] Quinn Tester:\nQA retest');
    expect(text.indexOf('In build 91')).toBeLessThan(text.indexOf('QA retest'));
    expect(text).toContain('## Links\n- PR: https://example.org/pr/1');
    expect(srv.calls.every((c) => isReadOnlyCall(c.name, c.args.action))).toBe(
      true,
    );
  });

  it('refuses a key of another project before asking the server', async () => {
    const srv = server();
    await expect(detailsWith(srv).getIssue('ZZZ-1')).rejects.toThrow(
      'Project ZZZ is not readable here',
    );
    await expect(detailsWith(srv).getIssue('nonsense')).rejects.toThrow(
      'is not a ticket key',
    );
    expect(srv.connect).not.toHaveBeenCalled();
  });

  it('still reads a ticket when links are not available', async () => {
    const srv = server({
      'workitem_link list': () => {
        throw new Error('404');
      },
    });
    await expect(detailsWith(srv).getIssue('ABC-144')).resolves.not.toContain(
      '## Links',
    );
  });

  it('searches within the allowed projects', async () => {
    const text = await detailsWith(server()).search('stale pick');
    expect(text).toContain('1 ticket(s) for "stale pick"');
    expect(text).toContain('ABC-144 — Filter keeps a stale pick');
    expect(text).not.toContain('ZZZ-1');
    await expect(
      detailsWith(
        server({ 'workitem search': () => ({ result: { issues: [] } }) }),
      ).search('nothing'),
    ).resolves.toBe('No ticket matches "nothing".');
  });

  it('gives the model Plane tools under Plane and Jira’s under Jira', async () => {
    const code = { repos: () => [] } as any;
    const targets = { tiers: () => [], roles: () => [] } as any;
    const names = (issues: any) =>
      new PmToolbox(code, targets, {} as any, { issues })
        .specs()
        .map((s) => s.name)
        .filter((n) => /issue|plane_/.test(n));
    const plane = detailsWith(server());
    expect(names(plane)).toEqual(['plane_get_issue', 'plane_search']);
    const jira = {
      isConfigured: () => true,
      getIssue: jest.fn(),
      recentComments: jest.fn(),
    };
    expect(names(jira)).toEqual(['jira_get_issue']);

    const ctx = {
      chatId: 1,
      requesterId: 1,
      canReadCode: true,
      proposal: null,
    } as any;
    const toolbox = new PmToolbox(code, targets, {} as any, { issues: plane });
    const out = await toolbox.run('plane_get_issue', { key: 'abc-144' }, ctx);
    expect(out).toContain('<tool_data source="plane:ABC-144">');
    await expect(
      toolbox.run('plane_search', { query: 'stale' }, ctx),
    ).resolves.toContain('<tool_data source="plane:search">');
    // The same key can be another ticket in Jira: its tool stays shut
    await expect(
      toolbox.run('jira_get_issue', { key: 'ABC-144' }, ctx),
    ).rejects.toThrow('Ticket access is not configured.');
    await expect(
      new PmToolbox(code, targets, {} as any, { issues: jira }).run(
        'plane_get_issue',
        { key: 'ABC-1' },
        ctx,
      ),
    ).rejects.toThrow('Ticket access is not configured.');
  });
});
