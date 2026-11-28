import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IProjectSource,
  SourceResult,
} from '@application/project-manager/project-source.interface';
import {
  IssueFact,
  issueMetrics,
  issueSignals,
} from '@application/project-manager/metrics';
import { teamIssues } from '@application/project-manager/team';
import { FLOW_WEEKS, weeklyFlow } from '@application/project-manager/load';
import {
  ReleaseIssue,
  ReleaseIssues,
} from '@application/project-manager/release';
import { areaView } from '@application/project-manager/areas';
import { hangingWork } from '@application/project-manager/hanging';
import {
  IssueHistory,
  parseStatusMap,
  Stage,
  stageFor,
} from '@application/project-manager/stages';
import { oneLine, shortDate } from '@infrastructure/project-manager/http-json';
import { PlaneClient } from '@infrastructure/project-manager/plane-client';
import {
  planeSettings,
  trackerProjects,
} from '@infrastructure/project-manager/tracker';

// The issue tracker section read from Plane instead of Jira. It fills the
// same application types (IssueFact and the builders on top of it), so the
// metrics, the team page and the alerts do not know which tracker they read.
//
// What Plane has no counterpart for, and how it is mapped:
// - issue type      → a label "type: bug" / "type: story" (else Task)
// - components      → the other labels (PM_PLANE_AREA_LABELS narrows them)
// - fixVersion      → PM_RELEASE_VERSION names a label, a cycle or a module
// - status category → the state group
// Status history, sprints and "blocked by" need one request per ticket and
// are not read here.

const ITEM_LIMIT = 1500;
const DAY = 86_400_000;
const TYPE_LABEL = /^type\s*:\s*(.+)$/i;
const ITEM_FIELDS = [
  'id',
  'sequence_id',
  'name',
  'description_html',
  'priority',
  'state',
  'assignees',
  'labels',
  'created_at',
  'updated_at',
  'completed_at',
  'target_date',
  'parent',
  'external_source',
  'external_id',
  'created_by',
].join(',');

type Ref = string | { id?: string } | null | undefined;

export interface PlaneWorkItem {
  id: string;
  sequence_id: number;
  name?: string;
  description_html?: string | null;
  priority?: string | null;
  state?: Ref;
  assignees?: Ref[];
  labels?: Ref[];
  created_at?: string;
  updated_at?: string;
  completed_at?: string | null;
  target_date?: string | null;
  parent?: Ref;
  external_source?: string | null;
  external_id?: string | null;
  created_by?: Ref;
}

interface PlaneState {
  id: string;
  name?: string;
  group?: string;
  sequence?: number;
}

interface PlaneNamed {
  id: string;
  name?: string;
}

export interface PlaneMember {
  id?: string;
  first_name?: string;
  last_name?: string;
  display_name?: string;
  // Some versions wrap the user: { member: { … } }
  member?: PlaneMember;
}

interface PlaneCycle extends PlaneNamed {
  start_date?: string | null;
  end_date?: string | null;
}

interface PlaneProject {
  id: string;
  identifier?: string;
}

const idOf = (ref: Ref): string =>
  typeof ref === 'string' ? ref : ref?.id ?? '';

// A cycle or module membership row names its work item as `issue`; a plain
// work item (newer versions) is its own id
const memberOf = (row: unknown): string => {
  if (typeof row === 'string') return row;
  const r = row as { issue?: Ref; work_item?: Ref; id?: string } | null;
  return idOf(r?.issue) || idOf(r?.work_item) || r?.id || '';
};

// "First Last" when the profile has both, else the display name. Never the
// email: names go into prompts and pages.
export const personName = (
  member: PlaneMember,
  aliases: Record<string, string> = {},
): string => {
  const m = member.member ?? member;
  const full = [m.first_name, m.last_name]
    .map((v) => (v ?? '').trim())
    .filter(Boolean)
    .join(' ');
  const name = full || (m.display_name ?? '').trim() || '?';
  return aliases[name.toLowerCase()] ?? name;
};

// "Sam=Sam Smith, sam_s=Sam Smith": the name Plane gives → the name
// the team settings (roles, GitHub logins, absences) already use
export const parseNames = (raw: string | undefined): Record<string, string> => {
  const map: Record<string, string> = {};
  for (const part of (raw ?? '').split(',')) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const from = part.slice(0, at).trim().toLowerCase();
    const to = part.slice(at + 1).trim();
    if (from && to) map[from] = to;
  }
  return map;
};

type Category = IssueFact['category'] | 'cancelled';

// Cancelled is its own answer: it is neither open work nor delivered work
export const categoryOf = (group: string | undefined): Category => {
  switch ((group ?? '').toLowerCase()) {
    case 'started':
      return 'indeterminate';
    case 'completed':
      return 'done';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'new';
  }
};

const capital = (v: string): string =>
  v ? v[0].toUpperCase() + v.slice(1).toLowerCase() : v;

export const typeOf = (labels: string[], name: string): string => {
  for (const label of labels) {
    const m = label.match(TYPE_LABEL);
    if (m) return capital(m[1].trim());
  }
  return labels.some((l) => /^bug$/i.test(l)) || /^\s*\[bug\]/i.test(name)
    ? 'Bug'
    : 'Task';
};

const PRIORITY: Record<string, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

// A ticket imported from Jira is created in Plane on the import day; the
// import leaves the original date and reporter in a footer of the
// description. Times there carry no zone and are read as UTC.
const IMPORT_FOOTER =
  /Imported from Jira[\s\S]{0,300}?Reporter:\s*([^·\n]{1,80}?)\s*·\s*created\s+(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/;

export const importedMeta = (
  item: PlaneWorkItem,
): { created: string; reporter: string } | null => {
  if (item.external_source !== 'jira' || !item.description_html) return null;
  const tail = item.description_html
    .slice(-2000)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  const m = tail.match(IMPORT_FOOTER);
  if (!m) return null;
  const created = `${m[2]}T${m[3] ?? '00:00'}:00.000Z`;
  // Only an earlier date is believable: the footer can be edited by anyone
  if (
    Number.isNaN(Date.parse(created)) ||
    !item.created_at ||
    Date.parse(created) >= Date.parse(item.created_at)
  )
    return null;
  return { created, reporter: m[1].trim() };
};

export interface PlaneContext {
  identifier: string;
  states: Map<string, PlaneState>;
  labels: Map<string, string>;
  people: Map<string, string>;
  // Work item id → its key (ABC-12)
  keys: Map<string, string>;
  // Work item id → the cycle running now
  cycles: Map<string, string>;
  // Ids in the release scope; null when no scope is set or found
  scope: Set<string> | null;
  releaseVersion: string | null;
  // Lower-cased label names that are product areas; null = every label
  // that is not a type or the release label
  areaLabels: Set<string> | null;
}

export interface PlaneRow {
  fact: IssueFact;
  cancelled: boolean;
  reporter: string | null;
  // Assignees after the first: the fact holds one owner
  others: string[];
  parent: string | null;
  labels: string[];
  sprint: string | null;
  // Old Jira key, when the summary does not already carry it
  was: string | null;
  imported: boolean;
  importedAt: string | null;
  stateOrder: number;
}

export const toRow = (item: PlaneWorkItem, ctx: PlaneContext): PlaneRow => {
  const state = ctx.states.get(idOf(item.state));
  const category = categoryOf(state?.group);
  const labelNames = (item.labels ?? [])
    .map((l) => ctx.labels.get(idOf(l)) ?? '')
    .filter(Boolean);
  const plain = labelNames.filter((l) => !TYPE_LABEL.test(l));
  const release = (ctx.releaseVersion ?? '').toLowerCase();
  const components = plain.filter((l) =>
    ctx.areaLabels
      ? ctx.areaLabels.has(l.toLowerCase())
      : l.toLowerCase() !== release,
  );
  const assignees = (item.assignees ?? [])
    .map((a) => ctx.people.get(idOf(a)) ?? '')
    .filter(Boolean);
  const meta = importedMeta(item);
  const name = item.name ?? '';
  const priority = (item.priority ?? '').toLowerCase();
  const imported = item.external_source === 'jira';
  const oldKey = imported ? (item.external_id ?? '').trim() : '';
  const done = category === 'done';
  return {
    fact: {
      key: `${ctx.identifier}-${item.sequence_id}`,
      summary: name,
      blockedBy: [],
      type: typeOf(labelNames, name),
      status: state?.name ?? '?',
      category: category === 'cancelled' ? 'done' : category,
      priority: PRIORITY[priority] ? capital(priority) : null,
      assignee: assignees[0] ?? null,
      fixVersions:
        ctx.scope?.has(item.id) && ctx.releaseVersion
          ? [ctx.releaseVersion]
          : [],
      created: meta?.created ?? item.created_at ?? null,
      doneAt: done ? item.completed_at ?? item.updated_at ?? null : null,
      // Unknown without the ticket's activity; never guessed from "updated"
      statusSince: null,
      due: item.target_date ?? null,
      components,
      updated: item.updated_at ?? null,
      statusExact: false,
    },
    cancelled: category === 'cancelled',
    reporter: meta?.reporter ?? ctx.people.get(idOf(item.created_by)) ?? null,
    others: assignees.slice(1),
    parent: ctx.keys.get(idOf(item.parent)) ?? null,
    labels: plain,
    sprint: ctx.cycles.get(item.id) ?? null,
    was: oldKey && !name.includes(oldKey) ? oldKey : null,
    imported,
    importedAt: imported ? item.created_at ?? null : null,
    stateOrder: state?.sequence ?? Number.MAX_SAFE_INTEGER,
  };
};

// The same columns, in the same order, as the Jira reader's lines: the
// personal view picks a person's tickets by the assignee column and the
// "by <reporter>" field.
export const formatRow = (row: PlaneRow, areasSet = false): string => {
  const f = row.fact;
  const comp = areasSet ? f.components ?? [] : [];
  const labels = row.labels.filter((l) => !comp.includes(l));
  return [
    f.key,
    f.status,
    f.type,
    f.priority ?? '-',
    f.assignee ?? 'UNASSIGNED',
    row.reporter ? `by ${row.reporter}` : '',
    row.parent ? `parent ${row.parent}` : '',
    row.others.length ? `also ${row.others.join(', ')}` : '',
    row.was ? `was ${row.was}` : '',
    labels.length ? `labels ${labels.join(',')}` : '',
    f.fixVersions.length ? `fix ${f.fixVersions.join(',')}` : '',
    comp.length ? `comp ${comp.join(',')}` : '',
    row.sprint ? `sprint ${row.sprint}` : '',
    f.due ? `due ${f.due}` : '',
    `created ${shortDate(f.created)}`,
    `updated ${shortDate(f.updated)}`,
    f.doneAt ? `resolved ${shortDate(f.doneAt)}` : '',
    oneLine(f.summary, 140),
  ]
    .filter(Boolean)
    .join(' | ');
};

const rank = (f: IssueFact): number =>
  PRIORITY[(f.priority ?? '').toLowerCase()] ?? 0;

const time = (iso: string | null | undefined): number =>
  iso ? Date.parse(iso) || 0 : 0;

interface ProjectRead {
  rows: PlaneRow[];
  capped: boolean;
  // How the release version was understood, or why it could not be
  scopeKind: string | null;
  scopeError: string | null;
}

@Injectable()
export class PlaneIssueReader implements IProjectSource {
  readonly source = 'issues' as const;
  private readonly client: PlaneClient;
  private readonly projects: string[];
  private readonly releaseDate: string | null;
  private readonly releaseVersion: string | null;
  private readonly statusMap: Record<string, Stage>;
  private readonly names: Record<string, string>;
  private readonly areaLabels: Set<string> | null;

  constructor(config: ConfigService) {
    const plane = planeSettings(config);
    this.client = new PlaneClient(plane.baseUrl, plane.apiKey, plane.workspace);
    this.projects = trackerProjects(config).filter((p) =>
      /^[A-Z][A-Z0-9]{1,9}$/.test(p),
    );
    const releaseDate = (config.get<string>('PM_RELEASE_DATE') ?? '').trim();
    this.releaseDate = /^\d{4}-\d{2}-\d{2}$/.test(releaseDate)
      ? releaseDate
      : null;
    this.releaseVersion =
      (config.get<string>('PM_RELEASE_VERSION') ?? '').trim() || null;
    this.statusMap = parseStatusMap(config.get<string>('PM_STATUS_MAP'));
    this.names = parseNames(config.get<string>('PM_PLANE_NAMES'));
    const areas = (config.get<string>('PM_PLANE_AREA_LABELS') ?? '')
      .split(',')
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean);
    this.areaLabels = areas.length ? new Set(areas) : null;
  }

  isConfigured(): boolean {
    return Boolean(this.client.isConfigured() && this.projects.length);
  }

  async fetch(now = new Date()): Promise<SourceResult> {
    const { items: all } = await this.client.list<PlaneProject>('projects/');
    const projects = all.filter((p) =>
      this.projects.includes((p.identifier ?? '').toUpperCase()),
    );
    if (!projects.length)
      throw new Error('No Plane project matches PM_PLANE_PROJECTS');

    const reads: ProjectRead[] = [];
    for (const project of projects)
      reads.push(await this.readProject(project, now));
    const capped = reads.some((r) => r.capped);
    const rows = reads.flatMap((r) => r.rows).filter((r) => !r.cancelled);
    const scopeKind = reads.find((r) => r.scopeKind)?.scopeKind ?? null;
    const scopeError = scopeKind
      ? null
      : reads.find((r) => r.scopeError)?.scopeError ?? null;
    // Without a scope the numbers are for all open work, as when no
    // release version is set
    const version = scopeKind ? this.releaseVersion : null;

    const t = now.getTime();
    const closedSince = (days: number) =>
      rows.filter(
        (r) =>
          r.fact.category === 'done' && time(r.fact.doneAt) >= t - days * DAY,
      );
    const open = rows
      .filter((r) => r.fact.category !== 'done')
      .sort(
        (a, b) =>
          a.stateOrder - b.stateOrder ||
          rank(b.fact) - rank(a.fact) ||
          time(b.fact.updated) - time(a.fact.updated),
      );
    const done14 = closedSince(14).sort(
      (a, b) => time(b.fact.doneAt) - time(a.fact.doneAt),
    );
    const weeks = FLOW_WEEKS * 7;
    const done84 = closedSince(weeks).map((r) => r.fact);
    const created84 = rows
      .filter((r) => time(r.fact.created) >= t - weeks * DAY)
      .map((r) => r.fact);
    const openFacts = open.map((r) => r.fact);
    const doneFacts = done14.map((r) => r.fact);

    const numbers: Record<string, number> = {};
    const metrics = issueMetrics(
      openFacts,
      doneFacts,
      now,
      {
        releaseDate: this.releaseDate,
        releaseVersion: version,
        openCapped: capped,
        doneCapped: capped,
      },
      numbers,
    );
    const header =
      'key | status | type | priority | assignee | by reporter | … | summary\n';
    const more = capped ? ` (capped at ${ITEM_LIMIT} tickets read)` : '';
    const line = (r: PlaneRow) => formatRow(r, Boolean(this.areaLabels));
    const text = [
      `## Computed metrics (exact, from the lists below; computed ${now
        .toISOString()
        .slice(0, 16)} UTC)\n${metrics}`,
      this.notes(rows, scopeKind, scopeError),
      `## Open issues: ${open.length}${more}\n${header}${open
        .map(line)
        .join('\n')}`,
      `## Done in the last 14 days: ${done14.length}${more}\n${header}${done14
        .map(line)
        .join('\n')}`,
    ].join('\n\n');

    const details = {
      ...teamIssues(openFacts, doneFacts, now, version, capped, {
        stage: this.stageName,
      }),
      flow: weeklyFlow(done84, created84, now, capped),
      // Both need each ticket's activity, one request per ticket
      stages: null,
      sprints: null,
      // Oldest change first, as the page expects
      hanging: hangingWork(
        [...openFacts].sort((a, b) => time(a.updated) - time(b.updated)),
        version,
        capped,
      ),
      areas: areaView(openFacts, done84, created84, now, capped),
      release: this.release(rows, scopeKind, scopeError, capped),
    } as unknown as Record<string, unknown>;
    const signals = issueSignals(openFacts, version);
    // Counts from a capped list are lower bounds; as a trend they would read
    // as "no change" while scope grows
    return capped
      ? { text, signals, details }
      : { text, metrics: numbers, signals, details };
  }

  private readonly stageName = (status: string, category?: string) =>
    stageFor(
      status,
      category as IssueHistory['category'] | undefined,
      this.statusMap,
    ).stage;

  // What the model must know to read these lists honestly
  private notes(
    rows: PlaneRow[],
    scopeKind: string | null,
    scopeError: string | null,
  ): string {
    const notes = [
      'Source: Plane. Time in a status and "blocked by" links are not read, so a ticket\'s days in status are unknown; do not infer them from "updated".',
    ];
    const imported = rows.filter((r) => r.imported);
    if (imported.length) {
      const day = imported
        .map((r) => r.importedAt ?? '')
        .filter(Boolean)
        .sort()[0]
        ?.slice(0, 10);
      notes.push(
        `${imported.length} of ${rows.length} tickets were imported from Jira${
          day ? ` on ${day}` : ''
        }: the summary starts with the old Jira key in brackets (or the line has "was <key>"), and "created" is the original Jira date. Work closed before the import is not in Plane, so pace and totals cover only what was closed since.`,
        'The old Jira keys and the Plane keys use the same prefix and overlapping numbers. A key in a pull request, branch or document from before the import is a Jira key: match it by the bracketed key in a summary, never by the Plane key with the same number.',
      );
    }
    if (scopeKind) notes.push(`Release scope: ${scopeKind}.`);
    if (scopeError)
      notes.push(
        `Release scope is not applied: ${scopeError}. The numbers above are for all open work.`,
      );
    return `## Tracker notes\n${notes.map((n) => `- ${n}`).join('\n')}`;
  }

  private release(
    rows: PlaneRow[],
    scopeKind: string | null,
    scopeError: string | null,
    capped: boolean,
  ): ReleaseIssues | null {
    if (!this.releaseVersion) return null;
    if (!scopeKind)
      return {
        version: this.releaseVersion,
        capped: false,
        issues: [],
        error: scopeError ?? 'The release scope could not be read',
      };
    const version = this.releaseVersion;
    return {
      version,
      capped,
      issues: rows
        .filter((r) => r.fact.fixVersions.includes(version))
        .sort((a, b) => time(a.fact.created) - time(b.fact.created))
        .map(
          (r): ReleaseIssue => ({
            key: r.fact.key,
            summary: (r.fact.summary ?? '').slice(0, 140),
            type: r.fact.type,
            status: r.fact.status,
            category: r.fact.category,
            priority: r.fact.priority,
            assignee: r.fact.assignee,
            reporter: r.reporter,
            created: r.fact.created,
            doneAt: r.fact.category === 'done' ? r.fact.doneAt : null,
            statusSince: null,
            blockedBy: [],
            // When it joined the scope is in the ticket's activity
            addedAt: r.fact.created,
            stage: this.stageName(r.fact.status, r.fact.category),
          }),
        ),
    };
  }

  private async readProject(
    project: PlaneProject,
    now: Date,
  ): Promise<ProjectRead> {
    const base = `projects/${project.id}`;
    const [states, labels, members, cycles] = await Promise.all([
      this.client.list<PlaneState>(`${base}/states/`),
      this.client.list<PlaneNamed>(`${base}/labels/`),
      this.client.list<PlaneMember>(`${base}/members/`),
      this.client.list<PlaneCycle>(`${base}/cycles/`),
    ]);
    const items = await this.client.list<PlaneWorkItem>(
      `${base}/work-items/`,
      { fields: ITEM_FIELDS, order_by: '-created_at' },
      ITEM_LIMIT,
    );
    const identifier = (project.identifier ?? '').toUpperCase();
    const labelNames = new Map(
      labels.items.map((l) => [l.id, (l.name ?? '').trim()]),
    );

    // The cycles running today, for the "sprint" field of a line
    const today = now.toISOString().slice(0, 10);
    const running = cycles.items.filter(
      (c) =>
        c.start_date &&
        c.start_date.slice(0, 10) <= today &&
        (!c.end_date || c.end_date.slice(0, 10) >= today),
    );
    const membership = new Map<string, string[]>();
    const membersOf = async (kind: 'cycle' | 'module', id: string) => {
      const cached = membership.get(id);
      if (cached) return cached;
      const { items: rows } = await this.client.list<unknown>(
        `${base}/${kind}s/${id}/${kind}-issues/`,
      );
      const ids = rows.map(memberOf).filter(Boolean);
      membership.set(id, ids);
      return ids;
    };
    const cycleOf = new Map<string, string>();
    for (const cycle of running.slice(0, 2)) {
      try {
        for (const id of await membersOf('cycle', cycle.id))
          cycleOf.set(id, cycle.name ?? '');
      } catch {
        // The lists still stand without the sprint field
      }
    }

    let scope: Set<string> | null = null;
    let scopeKind: string | null = null;
    let scopeError: string | null = null;
    const version = this.releaseVersion;
    if (version) {
      const same = (name?: string) =>
        (name ?? '').trim().toLowerCase() === version.toLowerCase();
      try {
        const label = labels.items.find((l) => same(l.name));
        const cycle = cycles.items.find((c) => same(c.name));
        if (label) {
          scope = new Set(
            items.items
              .filter((i) => (i.labels ?? []).some((l) => idOf(l) === label.id))
              .map((i) => i.id),
          );
          scopeKind = `tickets with the label "${version}"`;
        } else if (cycle) {
          scope = new Set(await membersOf('cycle', cycle.id));
          scopeKind = `tickets in the cycle "${version}"`;
        } else {
          const modules = await this.client.list<PlaneNamed>(
            `${base}/modules/`,
          );
          const found = modules.items.find((m) => same(m.name));
          if (found) {
            scope = new Set(await membersOf('module', found.id));
            scopeKind = `tickets in the module "${version}"`;
          } else {
            scopeError = `no label, cycle or module is named "${version}"`;
          }
        }
      } catch (error) {
        scopeError = `the release scope "${version}" could not be read (${
          error instanceof Error ? error.message : 'error'
        })`;
      }
    }

    const ctx: PlaneContext = {
      identifier,
      states: new Map(states.items.map((s) => [s.id, s])),
      labels: labelNames,
      people: new Map(
        members.items
          .map((m): [string, string] => [
            (m.member ?? m).id ?? '',
            personName(m, this.names),
          ])
          .filter(([id]) => id),
      ),
      keys: new Map(
        items.items.map((i) => [i.id, `${identifier}-${i.sequence_id}`]),
      ),
      cycles: cycleOf,
      scope,
      releaseVersion: version,
      areaLabels: this.areaLabels,
    };
    return {
      rows: items.items.map((i) => toRow(i, ctx)),
      capped: items.capped,
      scopeKind,
      scopeError,
    };
  }
}
