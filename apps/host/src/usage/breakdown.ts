import {
  MAX_BREAKDOWN_ROWS,
  MAX_TOP_SESSIONS,
  priceTotals,
  totalTokens,
  usageToolName,
  type ConnectionId,
  type PriceList,
  type UsageBreakdownBy,
  type UsageBreakdownRow,
  type UsageChoices,
  type UsageFilter,
  type UsageOpens,
  type UsageSessionKind,
  type UsageTool,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import {
  addUp,
  groupBy,
  sliceUsage,
  sliceWhere,
  SUM_COLUMNS,
  tokensOf,
  type SliceSums,
  type Where,
} from './slices.ts';

/*
 * The Usage view's Breakdown and filter menus, from the sums per quarter
 * of an hour: a row per model, project, tool, account or day, or the runs
 * and chats that spent most, each with its tokens, cost and sessions.
 */

/** Names the account a connection id stands for. */
export type AccountName = (id: ConnectionId) => string;

/** One group's sums for a tool and model, and the project of a session. */
interface KeyedSums extends SliceSums {
  key: string;
  project: string;
}

export interface BreakdownOptions {
  db: WorkspaceDb;
  prices: PriceList;
  by: UsageBreakdownBy;
  where: Where;
  /** The chart's buckets, for the breakdown by day. */
  spans: readonly { start: string; end: string }[];
  /** Each bucket's sums per tool and model, for the breakdown by day. */
  byBucket: readonly (readonly SliceSums[])[];
  /** Which tools and models are priced at their own cost (`reportedCosts`). */
  reportedCost: ReadonlySet<string>;
  accountName: AccountName;
}

/** The column each breakdown groups by, in `usage_slices`. */
const COLUMN = {
  model: 'slice.model',
  project: 'slice.project',
  tool: 'slice.tool',
  account: 'slice.account',
  top: 'slice.session',
} as const;

/** A row per what `by` names, the most spent first. */
export function usageBreakdown(options: BreakdownOptions): UsageBreakdownRow[] {
  const { by } = options;
  if (by === 'day') return dayRows(options);
  const table = by === 'top' ? 'usage_session_slices' : 'usage_slices';
  const groups = groupBy(
    keyedSums(options.db, table, COLUMN[by], options.where),
    (sums) => sums.key,
  );
  const sessions =
    by === 'top'
      ? undefined
      : sessionCounts(options.db, COLUMN[by], options.where);
  const rows = [...groups].map(([key, sums]) => ({
    key,
    sums,
    ...spent(options, sums),
    // A Top row is one session.
    sessions: sessions ? (sessions.get(key) ?? 0) : 1,
  }));
  const kept =
    by === 'top'
      ? topRows(rows)
      : rows.sort(mostSpent).slice(0, MAX_BREAKDOWN_ROWS);
  const names = new Names(options.db);
  loadNames(names, by, kept);
  return kept.map(({ key, sums, ...row }) => ({
    key,
    ...row,
    ...describe({ by, key, sums, names, accountName: options.accountName }),
  }));
}

/** Its tools, the most tokens first, its tokens and its cost. */
function spent(
  { prices, reportedCost }: Pick<BreakdownOptions, 'prices' | 'reportedCost'>,
  slices: readonly SliceSums[],
): Pick<UsageBreakdownRow, 'tools' | 'tokens' | 'cost'> {
  const perModel = addUp(slices);
  const tools = [...groupBy(perModel, (sums) => sums.tool)]
    .map(([tool, models]) => ({ tool, tokens: totalTokens(tokensOf(models)) }))
    .sort((a, b) => b.tokens - a.tokens)
    .map(({ tool }) => tool);
  return {
    tools,
    tokens: tokensOf(perModel),
    cost: priceTotals(
      prices,
      slices.map((slice) => sliceUsage(slice, reportedCost)),
    ),
  };
}

type Spent = Pick<UsageBreakdownRow, 'tokens' | 'cost'>;

/** The most dollars first, then the most tokens. */
function mostSpent(a: Spent, b: Spent): number {
  return (
    b.cost.usd - a.cost.usd || totalTokens(b.tokens) - totalTokens(a.tokens)
  );
}

/**
 * The sessions that cost most and the ones that took the most tokens, so
 * the list holds the top ones whichever the view counts in.
 */
function topRows<T extends Spent & { key: string }>(rows: T[]): T[] {
  const byCost = [...rows].sort(mostSpent).slice(0, MAX_TOP_SESSIONS);
  const byTokens = [...rows]
    .sort((a, b) => totalTokens(b.tokens) - totalTokens(a.tokens))
    .slice(0, MAX_TOP_SESSIONS);
  return [...new Map([...byCost, ...byTokens].map((row) => [row.key, row]))]
    .map(([, row]) => row)
    .sort(mostSpent);
}

function keyedSums(
  db: WorkspaceDb,
  table: 'usage_slices' | 'usage_session_slices',
  column: string,
  where: Where,
): KeyedSums[] {
  return db.$client
    .prepare(
      `SELECT ${column} AS key, slice.tool AS tool, slice.model AS model,
         max(slice.project) AS project, ${SUM_COLUMNS}
       FROM ${table} AS slice WHERE ${where.sql}
       GROUP BY 1, 2, 3`,
    )
    .all(...where.values) as KeyedSums[];
}

/** Sessions that spent something, per value of `column`. */
function sessionCounts(
  db: WorkspaceDb,
  column: string,
  where: Where,
): Map<string, number> {
  const rows = db.$client
    .prepare(
      `SELECT ${column} AS key, count(DISTINCT slice.session) AS sessions
       FROM usage_session_slices AS slice WHERE ${where.sql} GROUP BY 1`,
    )
    .all(...where.values) as { key: string; sessions: number }[];
  return new Map(rows.map((row) => [row.key, row.sessions]));
}

/** A row per bucket of the chart that spent anything, the newest first. */
function dayRows(options: BreakdownOptions): UsageBreakdownRow[] {
  const { db, spans, byBucket, where } = options;
  if (spans.length === 0) return [];
  const values = spans.map(() => '(?, ?, ?)').join(', ');
  const counts = db.$client
    .prepare(
      `WITH bucket(at, start, end) AS (VALUES ${values})
       SELECT bucket.at AS at, count(DISTINCT slice.session) AS sessions
       FROM bucket JOIN usage_session_slices AS slice
         ON slice.start >= bucket.start AND slice.start < bucket.end
       WHERE ${where.sql} GROUP BY bucket.at`,
    )
    .all(
      ...spans.flatMap((span, at) => [at, span.start, span.end]),
      ...where.values,
    ) as { at: number; sessions: number }[];
  const sessions = new Map(counts.map((row) => [row.at, row.sessions]));
  return spans
    .map((span, at) => ({ span, at, slices: byBucket[at] ?? [] }))
    .filter(({ slices }) => slices.length > 0)
    .reverse()
    .map(({ span, at, slices }) => ({
      key: span.start,
      name: '',
      ...spent(options, slices),
      sessions: sessions.get(at) ?? 0,
      opens: null,
    }));
}

/** Looks up the names of projects, runs and conversations, in batches. */
class Names {
  readonly #db: WorkspaceDb;
  readonly #known = new Map<string, Map<string, string>>();

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** The `title`, or `name`, of `id` in `table`; undefined when it is gone. */
  of(
    table: 'projects' | 'agent_runs' | 'conversations',
    id: string,
  ): string | undefined {
    return this.#known.get(table)?.get(id);
  }

  /** Reads the names of `ids` in `table` at once. */
  load(table: 'projects' | 'agent_runs' | 'conversations', ids: string[]) {
    const column = table === 'projects' ? 'name' : 'title';
    const rows = this.#db.$client
      .prepare(
        `SELECT id, ${column} AS name FROM ${table}
         WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids)) as { id: string; name: string }[];
    const known = this.#known.get(table) ?? new Map<string, string>();
    for (const row of rows) known.set(row.id, row.name);
    this.#known.set(table, known);
  }
}

/** A project as the Usage view names it. */
function projectName(names: Names, id: string): string {
  if (id === '') return 'No project';
  return names.of('projects', id) ?? 'Deleted project';
}

const SESSION_PREFIX: Record<string, UsageSessionKind> = {
  run: 'run',
  conversation: 'conversation',
  session: 'session',
};

/** What a session key (`run:<id>`) stands for. */
function sessionOf(key: string): { kind: UsageSessionKind; id: string } {
  const colon = key.indexOf(':');
  return {
    kind: SESSION_PREFIX[key.slice(0, colon)] ?? 'session',
    id: key.slice(colon + 1),
  };
}

const GONE: Record<UsageSessionKind, string> = {
  run: 'Deleted agent run',
  conversation: 'Deleted chat',
  session: 'Session',
};

type Described = Pick<UsageBreakdownRow, 'name' | 'opens' | 'session'>;

/** Names a row and says what it opens, once `loadNames` read the names. */
function describe({
  by,
  key,
  sums,
  names,
  accountName,
}: {
  by: Exclude<UsageBreakdownBy, 'day'>;
  key: string;
  sums: readonly KeyedSums[];
  names: Names;
  accountName: AccountName;
}): Described {
  switch (by) {
    case 'model':
      return { name: key === '' ? 'Unknown model' : key, opens: null };
    case 'tool':
      return {
        name: usageToolName(key as UsageTool),
        opens: { kind: 'tool', id: key as UsageTool },
      };
    case 'account':
      return {
        name: key === '' ? 'Unknown account' : accountName(key as ConnectionId),
        opens: {
          kind: 'account',
          id: key === '' ? null : (key as ConnectionId),
        },
      };
    case 'project':
      return {
        name: projectName(names, key),
        opens: { kind: 'project', id: key === '' ? null : key },
      };
    case 'top':
      return topSession(key, sums, names);
  }
}

function topSession(
  key: string,
  sums: readonly KeyedSums[],
  names: Names,
): Described {
  const { kind, id } = sessionOf(key);
  const project = sums.reduce(
    (most, each) => (each.project > most ? each.project : most),
    '',
  );
  const table = kind === 'run' ? 'agent_runs' : 'conversations';
  const title = kind === 'session' ? undefined : names.of(table, id);
  const opens: UsageOpens | null =
    title === undefined
      ? null
      : kind === 'run'
        ? { kind: 'run', id }
        : { kind: 'conversation', id };
  // A tool's own session (one outside Ariadne): named by its tool.
  const tool = sums[0]?.tool;
  const name =
    kind === 'session' && tool ? `${usageToolName(tool)} session` : GONE[kind];
  return {
    name: title || name,
    opens,
    session: {
      kind,
      project: project === '' ? '' : projectName(names, project),
    },
  };
}

/** Reads every name the rows will need, in one query per table. */
function loadNames(
  names: Names,
  by: UsageBreakdownBy,
  rows: readonly { key: string; sums: readonly KeyedSums[] }[],
): void {
  const keys = rows.map((row) => row.key);
  if (by === 'project') names.load('projects', keys.filter(Boolean));
  if (by !== 'top') return;
  const sessions = keys.map(sessionOf);
  names.load(
    'projects',
    rows.flatMap((row) => row.sums.map((each) => each.project)).filter(Boolean),
  );
  names.load(
    'agent_runs',
    sessions.filter((each) => each.kind === 'run').map((each) => each.id),
  );
  names.load(
    'conversations',
    sessions
      .filter((each) => each.kind === 'conversation')
      .map((each) => each.id),
  );
}

/**
 * What the filter menus offer: every tool, project and account that spent
 * over `from`..`to`, whatever is filtered, and those `filter` chose.
 */
export function usageChoices({
  db,
  from,
  to,
  filter,
  accountName,
  outside,
}: {
  db: WorkspaceDb;
  from: string;
  to: string;
  filter: UsageFilter;
  accountName: AccountName;
  outside: boolean;
}): UsageChoices {
  // Whatever else is filtered, but only what is counted at all.
  const where = sliceWhere(
    from,
    to,
    outside ? {} : { source: 'ariadne' },
    true,
  );
  const rows = db.$client
    .prepare(
      `SELECT DISTINCT slice.tool AS tool, slice.project AS project,
         slice.account AS account
       FROM usage_slices AS slice WHERE ${where.sql}`,
    )
    .all(...where.values) as {
    tool: UsageTool;
    project: string;
    account: string;
  }[];
  const tools = new Set(rows.map((row) => row.tool));
  if (filter.tool) tools.add(filter.tool);
  const projects = new Set(rows.map((row) => row.project));
  if (filter.project !== undefined) projects.add(filter.project ?? '');
  const accounts = new Set(rows.map((row) => row.account));
  if (filter.account !== undefined) accounts.add(filter.account ?? '');
  const names = new Names(db);
  names.load('projects', [...projects].filter(Boolean));
  return {
    tools: [...tools],
    projects: byName(
      [...projects].map((id) => ({
        id: id === '' ? null : id,
        name: projectName(names, id),
      })),
    ),
    accounts: byName(
      [...accounts].map((id) => ({
        id: id === '' ? null : (id as ConnectionId),
        name: id === '' ? 'Unknown account' : accountName(id as ConnectionId),
      })),
    ),
  };
}

/** By name, the one without an id (No project) last; at most the cap. */
function byName<T extends { id: string | null; name: string }>(
  choices: T[],
): T[] {
  return choices
    .sort(
      (a, b) =>
        Number(a.id === null) - Number(b.id === null) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, MAX_BREAKDOWN_ROWS);
}
