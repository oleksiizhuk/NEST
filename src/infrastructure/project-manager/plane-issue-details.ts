import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IIssueDetails,
  Remark,
} from '@application/project-manager/collaboration.interface';
import {
  listAll,
  PlaneMcpClient,
  PlaneMcpSession,
  planeMcpSettings,
} from '@infrastructure/project-manager/plane-mcp.client';
import {
  parseNames,
  personName,
  PlaneMember,
} from '@infrastructure/project-manager/plane-issue.reader';
import {
  PlaneActivity,
  PlaneComment,
} from '@infrastructure/project-manager/plane-person-feed';
import { planeHtmlToText } from '@infrastructure/project-manager/plane-text';
import {
  trackerLinkBase,
  trackerOf,
  trackerProjects,
} from '@infrastructure/project-manager/tracker';

// The model's ticket tools under Plane (plane_get_issue, plane_search),
// answered through Plane's MCP server: one ticket in full — description,
// status history, comments, links — and a search by words.

const KEY = /^([A-Z][A-Z0-9]{1,9})-(\d{1,7})$/;
const DESCRIPTION_MAX = 6000;
const COMMENT_MAX = 2500;
const MAX_COMMENTS = 15;
const MAX_MOVES = 40;
const NAMES_TTL_MS = 10 * 60_000;
const ITEM_FIELDS =
  'id,sequence_id,name,priority,state,assignees,labels,created_by,parent,created_at,updated_at,completed_at,target_date,description_html,project,external_id,external_source';

type Ref = string | { id?: string } | null | undefined;
const idOf = (ref: Ref): string =>
  (typeof ref === 'string' ? ref : ref?.id ?? '').toLowerCase();

interface Item {
  id: string;
  sequence_id?: number;
  name?: string;
  priority?: string | null;
  state?: Ref;
  assignees?: Ref[];
  labels?: Ref[];
  created_by?: Ref;
  created_at?: string;
  updated_at?: string;
  completed_at?: string | null;
  target_date?: string | null;
  description_html?: string | null;
  project?: Ref;
  external_id?: string | null;
  external_source?: string | null;
}

interface Named {
  id: string;
  name?: string;
}

interface Link {
  url?: string;
  title?: string | null;
}

interface Names {
  at: number;
  states: Map<string, string>;
  labels: Map<string, string>;
  people: Map<string, string>;
}

const stamp = (iso?: string | null): string =>
  iso ? iso.slice(0, 16).replace('T', ' ') : '—';

@Injectable()
export class PlaneIssueDetails implements IIssueDetails {
  readonly tracker = 'plane' as const;
  private readonly client: PlaneMcpClient;
  private readonly active: boolean;
  private readonly projects: string[];
  private readonly linkBase: string | null;
  private readonly aliases: Record<string, string>;
  // States, labels and members change rarely; per project id
  private readonly names = new Map<string, Names>();

  constructor(config: ConfigService) {
    this.client = new PlaneMcpClient(planeMcpSettings(config));
    this.active = trackerOf(config) === 'plane';
    this.projects = trackerProjects(config);
    this.linkBase = trackerLinkBase(config);
    this.aliases = parseNames(config.get<string>('PM_PLANE_NAMES'));
  }

  isConfigured(): boolean {
    return Boolean(
      this.active && this.client.isConfigured() && this.projects.length,
    );
  }

  private async namesOf(
    mcp: PlaneMcpSession,
    projectId: string,
  ): Promise<Names> {
    const cached = this.names.get(projectId);
    if (cached && Date.now() - cached.at < NAMES_TTL_MS) return cached;
    const target = { project_id: projectId };
    const states = await listAll<Named>(mcp, 'state', {
      action: 'list',
      ...target,
    });
    const labels = await listAll<Named>(mcp, 'label', {
      action: 'list',
      ...target,
    });
    const members = await listAll<PlaneMember>(mcp, 'member', {
      action: 'list_project',
      ...target,
    });
    const byId = (rows: Named[]) =>
      new Map(rows.map((r) => [r.id.toLowerCase(), (r.name ?? '').trim()]));
    const names: Names = {
      at: Date.now(),
      states: byId(states),
      labels: byId(labels),
      people: new Map(
        members
          .map((m): [string, string] => [
            ((m.member ?? m).id ?? '').toLowerCase(),
            personName(m, this.aliases),
          ])
          .filter(([id]) => id),
      ),
    };
    this.names.set(projectId, names);
    return names;
  }

  async getIssue(rawKey: string): Promise<string> {
    const key = rawKey.trim().toUpperCase();
    const parsed = key.match(KEY);
    if (!parsed) throw new Error(`"${rawKey}" is not a ticket key (ABC-123).`);
    if (!this.projects.includes(parsed[1]))
      throw new Error(
        `Project ${
          parsed[1]
        } is not readable here (allowed: ${this.projects.join(', ')}).`,
      );
    return this.client.session(async (mcp) => {
      const item = await mcp.call<Item>('workitem', {
        action: 'retrieve_by_identifier',
        workitem_identifier: key,
        fields: ITEM_FIELDS,
      });
      const projectId = idOf(item.project);
      if (!item?.id || !projectId) throw new Error(`Ticket ${key} not found.`);
      const names = await this.namesOf(mcp, projectId);
      const target = {
        action: 'list',
        project_id: projectId,
        workitem_id: item.id,
      };
      const activities = await listAll<PlaneActivity>(
        mcp,
        'workitem_activity',
        target,
        300,
      );
      const comments = await listAll<PlaneComment>(
        mcp,
        'workitem_comment',
        target,
        200,
      );
      // Links are a nicety: a ticket still reads without them
      const links = await listAll<Link>(mcp, 'workitem_link', target, 20).catch(
        () => [] as Link[],
      );
      return this.render(key, item, names, activities, comments, links);
    });
  }

  private render(
    key: string,
    item: Item,
    names: Names,
    activities: PlaneActivity[],
    comments: PlaneComment[],
    links: Link[],
  ): string {
    const who = (ref: Ref) => names.people.get(idOf(ref)) ?? 'someone';
    const assignees = (item.assignees ?? []).map(who);
    const labels = (item.labels ?? [])
      .map((l) => names.labels.get(idOf(l)) ?? '')
      .filter(Boolean);
    const moves = activities
      .filter((a) => a.field === 'state' && a.created_at)
      .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
    const said = comments
      .filter((c) => c.created_at)
      .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
    const old =
      item.external_source === 'jira' && item.external_id
        ? ` (Jira key before the import: ${item.external_id})`
        : '';
    return [
      `${key} — ${(item.name ?? '').trim()}${old}`,
      [
        `Status: ${names.states.get(idOf(item.state)) ?? '?'}`,
        `Priority: ${item.priority || '-'}`,
        `Assignee: ${assignees.join(', ') || 'UNASSIGNED'}`,
        `Reporter: ${who(item.created_by)}`,
        labels.length ? `Labels: ${labels.join(', ')}` : '',
        `Created: ${stamp(item.created_at)}`,
        `Updated: ${stamp(item.updated_at)}`,
        item.completed_at ? `Completed: ${stamp(item.completed_at)}` : '',
        item.target_date ? `Due: ${item.target_date}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
      this.linkBase ? `Link: ${this.linkBase}/browse/${key}` : '',
      `## Description\n${
        planeHtmlToText(item.description_html, DESCRIPTION_MAX, names.people) ||
        '(empty)'
      }`,
      `## Status history (UTC, oldest first${
        moves.length > MAX_MOVES ? `; last ${MAX_MOVES} of ${moves.length}` : ''
      })\n${
        moves
          .slice(-MAX_MOVES)
          .map(
            (a) =>
              `${stamp(a.created_at)} ${a.old_value ?? '?'} → ${
                a.new_value ?? '?'
              } (${who(a.actor)})`,
          )
          .join('\n') || '(no status changes)'
      }`,
      `## Comments (${said.length}${
        said.length > MAX_COMMENTS ? `, latest ${MAX_COMMENTS} shown` : ''
      }; UTC, oldest first)\n${
        said
          .slice(-MAX_COMMENTS)
          .map(
            (c) =>
              `[${stamp(c.created_at)}] ${who(
                idOf(c.actor) ? c.actor : c.created_by,
              )}:\n${planeHtmlToText(
                c.comment_html,
                COMMENT_MAX,
                names.people,
              )}`,
          )
          .join('\n\n') || '(no comments)'
      }`,
      links.length
        ? `## Links\n${links
            .filter((l) => /^https?:\/\//i.test(l.url ?? ''))
            .map((l) => `- ${l.title ? `${l.title}: ` : ''}${l.url}`)
            .join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  // Tickets whose title or key matches the words
  async search(query: string): Promise<string> {
    const q = query.trim().slice(0, 120);
    if (!q) throw new Error('Search needs a few words.');
    return this.client.session(async (mcp) => {
      const found = await mcp.call<{
        issues?: Array<{
          name?: string;
          sequence_id?: number;
          project__identifier?: string;
        }>;
      }>('workitem', { action: 'search', query: q });
      const rows = (found?.issues ?? [])
        .filter((i) =>
          this.projects.includes((i.project__identifier ?? '').toUpperCase()),
        )
        .slice(0, 25)
        .map(
          (i) =>
            `${(i.project__identifier ?? '').toUpperCase()}-${
              i.sequence_id
            } — ${(i.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)}`,
        );
      return rows.length
        ? `${
            rows.length
          } ticket(s) for "${q}" (read one with plane_get_issue):\n${rows.join(
            '\n',
          )}`
        : `No ticket matches "${q}".`;
    });
  }

  // Plane keeps comments per ticket; reading them for every recent ticket
  // would spend the API's minute budget. The person feed reads the ones
  // that matter instead.
  async recentComments(): Promise<Remark[]> {
    return [];
  }
}
