import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  FeedRead,
  IPersonFeed,
  TicketTrail,
  TrailComment,
  TrailMove,
} from '@application/project-manager/person-feed.interface';
import {
  IssueHistory,
  parseStatusMap,
  Stage,
  stageFor,
} from '@application/project-manager/stages';
import {
  listAll,
  PlaneMcpClient,
  PlaneMcpSession,
  planeMcpSettings,
} from '@infrastructure/project-manager/plane-mcp.client';
import {
  categoryOf,
  parseNames,
  personName,
  PlaneMember,
} from '@infrastructure/project-manager/plane-issue.reader';
import {
  mentionedIds,
  planeHtmlToText,
} from '@infrastructure/project-manager/plane-text';
import {
  trackerOf,
  trackerProjects,
} from '@infrastructure/project-manager/tracker';

// One person's tickets as a trail of status changes and comments, read
// through Plane's MCP server. Plane keeps both per ticket, so a read costs
// two calls for their ticket and one for someone else's (comments only, to
// find a mention); the caller sets how many it may spend.

const ITEM_FIELDS = 'id,sequence_id,name,state,assignees,created_by,updated_at';
const MAX_ITEMS = 1500;
const COMMENT_MAX = 2500;

type Ref = string | { id?: string } | null | undefined;
const idOf = (ref: Ref): string =>
  (typeof ref === 'string' ? ref : ref?.id ?? '').toLowerCase();

interface Item {
  id: string;
  sequence_id: number;
  name?: string;
  state?: Ref;
  assignees?: Ref[];
  created_by?: Ref;
  updated_at?: string;
}

interface State {
  id: string;
  name?: string;
  group?: string;
}

export interface PlaneActivity {
  id: string;
  created_at?: string;
  verb?: string;
  field?: string | null;
  old_value?: string | null;
  new_value?: string | null;
  old_identifier?: string | null;
  new_identifier?: string | null;
  actor?: Ref;
}

export interface PlaneComment {
  id: string;
  created_at?: string;
  comment_html?: string | null;
  actor?: Ref;
  created_by?: Ref;
}

interface Project {
  id: string;
  identifier?: string;
}

interface Page<T> {
  results?: T[];
  next_cursor?: string;
  next_page_results?: boolean;
}

const time = (iso: string | undefined): number =>
  iso ? Date.parse(iso) || 0 : 0;

export const toMoves = (
  activities: PlaneActivity[],
  ctx: {
    states: Map<string, State>;
    people: Map<string, string>;
    personId: string;
    stage: (name: string, group?: string) => Stage;
  },
): TrailMove[] =>
  activities
    .filter((a) => a.field === 'state' && a.created_at)
    .map((a): TrailMove => {
      const from = ctx.states.get((a.old_identifier ?? '').toLowerCase());
      const to = ctx.states.get((a.new_identifier ?? '').toLowerCase());
      const fromName = (a.old_value ?? from?.name ?? '?').trim();
      const toName = (a.new_value ?? to?.name ?? '?').trim();
      const actor = idOf(a.actor);
      return {
        id: a.id,
        at: a.created_at as string,
        by: ctx.people.get(actor) ?? 'someone',
        byPerson: actor === ctx.personId,
        from: fromName,
        to: toName,
        fromStage: ctx.stage(fromName, from?.group),
        toStage: ctx.stage(toName, to?.group),
      };
    })
    .sort((a, b) => time(a.at) - time(b.at));

export const toComments = (
  comments: PlaneComment[],
  ctx: { people: Map<string, string>; personId: string },
): TrailComment[] =>
  comments
    .filter((c) => c.created_at)
    .map((c): TrailComment => {
      const actor = idOf(c.actor) || idOf(c.created_by);
      return {
        id: c.id,
        at: c.created_at as string,
        by: ctx.people.get(actor) ?? 'someone',
        byPerson: actor === ctx.personId,
        text: planeHtmlToText(c.comment_html, COMMENT_MAX, ctx.people),
        mentionsPerson: mentionedIds(c.comment_html).includes(ctx.personId),
      };
    })
    .sort((a, b) => time(a.at) - time(b.at));

@Injectable()
export class PlanePersonFeed implements IPersonFeed {
  private readonly client: PlaneMcpClient;
  private readonly active: boolean;
  private readonly projects: string[];
  private readonly names: Record<string, string>;
  private readonly statusMap: Record<string, Stage>;

  constructor(config: ConfigService) {
    this.client = new PlaneMcpClient(planeMcpSettings(config));
    this.active = trackerOf(config) === 'plane';
    this.projects = trackerProjects(config).filter((p) =>
      /^[A-Z][A-Z0-9]{1,9}$/.test(p),
    );
    this.names = parseNames(config.get<string>('PM_PLANE_NAMES'));
    this.statusMap = parseStatusMap(config.get<string>('PM_STATUS_MAP'));
  }

  isConfigured(): boolean {
    return Boolean(
      this.active && this.client.isConfigured() && this.projects.length,
    );
  }

  read(
    person: string,
    since: Date,
    options: { budget: number; othersSince: Date },
  ): Promise<FeedRead> {
    return this.client.session((mcp) =>
      this.readWith(mcp, person, since, options),
    );
  }

  private readonly stage = (name: string, group?: string): Stage => {
    const category = group ? categoryOf(group) : undefined;
    return stageFor(
      name,
      (category === 'cancelled' ? 'done' : category) as
        | IssueHistory['category']
        | undefined,
      this.statusMap,
    ).stage;
  };

  // Newest change first, page by page, until a page reaches `since`
  private async changedItems(
    mcp: PlaneMcpSession,
    projectId: string,
    since: number,
  ): Promise<Item[]> {
    const rows: Item[] = [];
    let cursor = '';
    for (;;) {
      const page = await mcp.call<Page<Item> | Item[]>('workitem', {
        action: 'list',
        project_id: projectId,
        fields: ITEM_FIELDS,
        order_by: '-updated_at',
        per_page: 100,
        ...(cursor ? { cursor } : {}),
      });
      const results = Array.isArray(page) ? page : page.results ?? [];
      rows.push(...results);
      const oldest = results[results.length - 1];
      const more =
        !Array.isArray(page) &&
        Boolean(page.next_page_results && page.next_cursor) &&
        page.next_cursor !== cursor;
      if (
        !more ||
        !results.length ||
        rows.length >= MAX_ITEMS ||
        time(oldest?.updated_at) <= since
      )
        break;
      cursor = (page as Page<Item>).next_cursor as string;
    }
    return rows.filter((r) => time(r.updated_at) > since);
  }

  private async readWith(
    mcp: PlaneMcpSession,
    person: string,
    since: Date,
    options: { budget: number; othersSince: Date },
  ): Promise<FeedRead> {
    const all = await listAll<Project>(mcp, 'project', { action: 'list' });
    const projects = all.filter((p) =>
      this.projects.includes((p.identifier ?? '').toUpperCase()),
    );
    if (!projects.length)
      throw new Error('No Plane project matches PM_PLANE_PROJECTS');

    const wanted = person.trim().toLowerCase();
    const queue: Array<{
      item: Item;
      project: Project;
      mine: boolean;
      ctx: {
        states: Map<string, State>;
        people: Map<string, string>;
        personId: string;
        stage: (name: string, group?: string) => Stage;
      };
    }> = [];
    let known = false;
    for (const project of projects) {
      const [states, members] = [
        await listAll<State>(mcp, 'state', {
          action: 'list',
          project_id: project.id,
        }),
        await listAll<PlaneMember>(mcp, 'member', {
          action: 'list_project',
          project_id: project.id,
        }),
      ];
      const people = new Map(
        members
          .map((m): [string, string] => [
            ((m.member ?? m).id ?? '').toLowerCase(),
            personName(m, this.names),
          ])
          .filter(([id]) => id),
      );
      const personId =
        [...people].find(([, name]) => name.toLowerCase() === wanted)?.[0] ??
        '';
      if (!personId) continue;
      known = true;
      const ctx = {
        states: new Map(states.map((s) => [s.id.toLowerCase(), s])),
        people,
        personId,
        stage: this.stage,
      };
      for (const item of await this.changedItems(
        mcp,
        project.id,
        since.getTime(),
      )) {
        const mine =
          (item.assignees ?? []).some((a) => idOf(a) === personId) ||
          idOf(item.created_by) === personId;
        // A mention on someone else's old ticket is old news
        if (!mine && time(item.updated_at) <= options.othersSince.getTime())
          continue;
        queue.push({ item, project, mine, ctx });
      }
    }
    // The name is set by hand on the admin page: a typo must not look like
    // "nothing happened"
    if (!known)
      throw new Error(
        `No member of the Plane project is named "${person}" (see PM_PLANE_NAMES)`,
      );

    queue.sort((a, b) => time(a.item.updated_at) - time(b.item.updated_at));
    const trails: TicketTrail[] = [];
    let spent = 0;
    let cursor = since.toISOString();
    let more = false;
    for (const { item, project, mine, ctx } of queue) {
      const cost = mine ? 2 : 1;
      if (spent + cost > options.budget) {
        more = true;
        break;
      }
      spent += cost;
      const target = {
        action: 'list',
        project_id: project.id,
        workitem_id: item.id,
      };
      const activities = mine
        ? await listAll<PlaneActivity>(mcp, 'workitem_activity', target, 300)
        : [];
      const comments = await listAll<PlaneComment>(
        mcp,
        'workitem_comment',
        target,
        200,
      );
      const state = ctx.states.get(idOf(item.state));
      trails.push({
        key: `${(project.identifier ?? '').toUpperCase()}-${item.sequence_id}`,
        title: (item.name ?? '').trim(),
        status: state?.name ?? '?',
        assigned: (item.assignees ?? []).some((a) => idOf(a) === ctx.personId),
        created: idOf(item.created_by) === ctx.personId,
        updated: item.updated_at ?? '',
        moves: toMoves(activities, ctx),
        comments: toComments(comments, ctx),
      });
      if (item.updated_at) cursor = item.updated_at;
    }
    return { trails, cursor, more };
  }
}
