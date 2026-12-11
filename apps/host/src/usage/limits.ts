import {
  ConnectionId,
  MAX_LIMIT_ACCOUNTS,
  MAX_LIMIT_HITS,
  MAX_LIMIT_WINDOWS,
  usageBuckets,
  type AccountLimits,
  type LimitHit,
  type LimitTool,
  type LimitWindow,
  type RunLimit,
  type UnreportedUse,
  type UsageLimits,
  type UsageRange,
  type UsageTool,
} from '@ariadne/contracts';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import {
  usageLimitHitRuns,
  usageLimitHits,
  usageLimits,
  usageSlices,
} from '../db/usage-schema.ts';
import type { AccountName } from './breakdown.ts';
import { MAX_REPORTS, type LimitReport } from './limit-reports.ts';

/** Who reported limits: the tool, and as which connection. */
export interface LimitOwner {
  tool: LimitTool;
  /** The connection it signs in with (`ConnectionId`). */
  account: string;
}

const HOUR_MS = 3_600_000;
/** How long a reached limit without a reset time counts as the same one. */
const HIT_WITHOUT_RESET_MS = 5 * HOUR_MS;
/** How long reached limits are kept. */
const KEEP_HITS_MS = 400 * 24 * HOUR_MS;
/** Tools with no limits to report, whose recent use is shown instead. */
const UNREPORTED: readonly UsageTool[] = ['gemini', 'antigravity', 'copilot'];
const LIMIT_TOOLS: readonly LimitTool[] = ['claude', 'codex'];
/** Most window rows read for the Limits tab. */
const MAX_WINDOW_ROWS = MAX_LIMIT_ACCOUNTS * MAX_LIMIT_WINDOWS;

const CLAUDE_WINDOWS: Record<string, string> = {
  five_hour: 'Five hours',
  seven_day: 'Week',
  seven_day_opus: 'Week, Opus',
  seven_day_sonnet: 'Week, Sonnet',
  seven_day_overage_included: 'Week, with extra usage',
  overage: 'Extra usage',
};

/** A window's length in words: Five hours, Week, 3 days. */
function lengthName(minutes: number): string {
  if (minutes === 300) return 'Five hours';
  if (minutes === 7 * 24 * 60) return 'Week';
  const days = minutes / (24 * 60);
  const hours = minutes / 60;
  if (Number.isInteger(days)) return days === 1 ? 'Day' : `${days} days`;
  if (Number.isInteger(hours)) return hours === 1 ? 'Hour' : `${hours} hours`;
  return `${minutes} minutes`;
}

/** A window in words, as the Limits tab and a run's header name it. */
export function windowName(
  tool: LimitTool,
  window: string,
  minutes: number | null,
  label: string | null,
): string {
  if (tool === 'claude') {
    const known = CLAUDE_WINDOWS[window];
    if (known) return known;
    const words = window.replace(/[_-]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  const base =
    minutes !== null
      ? lengthName(minutes)
      : window.endsWith(':primary')
        ? 'Short window'
        : 'Long window';
  return label ? `${base}, ${label}` : base;
}

/** The connection id a row names, if it is one. */
function connectionOf(account: string): ConnectionId | undefined {
  const parsed = ConnectionId.safeParse(account);
  return parsed.success ? parsed.data : undefined;
}

type WindowRow = typeof usageLimits.$inferSelect;

/**
 * Each account's usage windows as Claude Code and Codex last reported
 * them (`usage_limits`), and the times a limit was reached
 * (`usage_limit_hits`) with the runs it stopped. Kept across restarts;
 * every window says when it was reported.
 */
export class LimitStore {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;
  readonly #listeners = new Set<(at: string) => void>();
  /** Why an account's limits could not be read lately, by tool and account. */
  readonly #problems = new Map<string, string>();

  constructor(db: WorkspaceDb, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  /** Hears when windows are reported or a limit is reached. */
  onChange(listener: (at: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Keeps the windows a tool reported for an account. Windows it leaves
   * out keep what was reported before, and so do fields it leaves empty.
   * A reached window counts as a hit, once until it resets.
   */
  report(owner: LimitOwner, reports: readonly LimitReport[]): void {
    if (reports.length === 0 || !connectionOf(owner.account)) return;
    const at = this.#now().toISOString();
    this.#db.transaction(() => {
      for (const report of reports.slice(0, MAX_REPORTS)) {
        this.#keep(owner, report, at);
        if (report.status === 'reached') this.#reached(owner, report, at);
      }
    });
    this.#problems.delete(`${owner.tool} ${owner.account}`);
    this.#announce(at);
  }

  /**
   * Says why an account's limits could not be read just now, or that they
   * could (null). Shown only for accounts the Limits tab lists anyway.
   */
  setProblem(tool: LimitTool, account: string, problem: string | null): void {
    const key = `${tool} ${account}`;
    if ((this.#problems.get(key) ?? null) === problem) return;
    if (problem === null) this.#problems.delete(key);
    else this.#problems.set(key, problem.slice(0, 500));
    this.#announce(this.#now().toISOString());
  }

  #announce(at: string): void {
    for (const listener of this.#listeners) listener(at);
  }

  #keep(owner: LimitOwner, report: LimitReport, at: string): void {
    const kept = (column: string) =>
      sql.raw(`coalesce(excluded.${column}, ${column})`);
    this.#db
      .insert(usageLimits)
      .values({
        tool: owner.tool,
        account: owner.account,
        window: report.window,
        minutes: report.minutes,
        label: report.label,
        usedPercent: report.usedPercent,
        resetsAt: report.resetsAt,
        status: report.status,
        plan: report.plan,
        asOf: at,
      })
      .onConflictDoUpdate({
        target: [usageLimits.tool, usageLimits.account, usageLimits.window],
        set: {
          minutes: kept('minutes'),
          label: kept('label'),
          usedPercent: kept('used_percent'),
          resetsAt: kept('resets_at'),
          status: report.status,
          plan: kept('plan'),
          asOf: at,
        },
      })
      .run();
  }

  /** Counts a reached window once until it resets. */
  #reached(owner: LimitOwner, report: LimitReport, at: string): void {
    const { tool, account } = owner;
    const last = this.#db
      .select()
      .from(usageLimitHits)
      .where(
        and(
          eq(usageLimitHits.tool, tool),
          eq(usageLimitHits.account, account),
          eq(usageLimitHits.window, report.window),
        ),
      )
      .orderBy(desc(usageLimitHits.reachedAt))
      .limit(1)
      .get();
    const lastingUntil =
      last &&
      (last.resetsAt ??
        new Date(
          Date.parse(last.reachedAt) + HIT_WITHOUT_RESET_MS,
        ).toISOString());
    if (!last || !lastingUntil || lastingUntil <= at) {
      this.#db
        .insert(usageLimitHits)
        .values({
          tool,
          account,
          window: report.window,
          reachedAt: at,
          resetsAt: report.resetsAt,
        })
        .run();
      const old = new Date(Date.parse(at) - KEEP_HITS_MS).toISOString();
      this.#db
        .delete(usageLimitHits)
        .where(sql`${usageLimitHits.reachedAt} < ${old}`)
        .run();
    } else if (report.resetsAt && last.resetsAt !== report.resetsAt) {
      this.#db
        .update(usageLimitHits)
        .set({ resetsAt: report.resetsAt })
        .where(eq(usageLimitHits.id, last.id))
        .run();
    }
  }

  /**
   * Counts `runId` as stopped by the latest hit of `window`: call it once
   * the run's turn failed after that window was reported reached.
   */
  stopped(owner: LimitOwner, window: string, runId: string): void {
    const hit = this.#db
      .select({ id: usageLimitHits.id })
      .from(usageLimitHits)
      .where(
        and(
          eq(usageLimitHits.tool, owner.tool),
          eq(usageLimitHits.account, owner.account),
          eq(usageLimitHits.window, window),
        ),
      )
      .orderBy(desc(usageLimitHits.reachedAt))
      .limit(1)
      .get();
    if (!hit) return;
    // The run may have been deleted meanwhile: then it stopped nothing.
    this.#db.$client
      .prepare(
        `INSERT OR IGNORE INTO usage_limit_hit_runs (hit_id, run_id)
         SELECT ?, id FROM agent_runs WHERE id = ?`,
      )
      .run(hit.id, runId);
    this.#announce(this.#now().toISOString());
  }

  /**
   * Every account that reported windows or spent tokens over the last
   * week, with its windows; the tools that report no limits, with their
   * recent use; and the limits reached over `range`, newest first.
   * `outside` says whether use outside Ariadne counts.
   */
  limits({
    range,
    names,
    outside,
  }: {
    range: UsageRange;
    names: AccountName;
    outside: boolean;
  }): UsageLimits {
    const now = this.#now();
    const rows = this.#db
      .select()
      .from(usageLimits)
      .orderBy(desc(usageLimits.asOf))
      .limit(MAX_WINDOW_ROWS)
      .all();
    const accounts = new Map<string, AccountLimits>();
    const accountOf = (tool: LimitTool, id: ConnectionId) => {
      const key = `${tool} ${id}`;
      let account = accounts.get(key);
      if (!account) {
        account = {
          tool,
          account: id,
          accountName: names(id),
          plan: null,
          windows: [],
          problem: this.#problems.get(key) ?? null,
        };
        accounts.set(key, account);
      }
      return account;
    };
    for (const row of rows) {
      const id = connectionOf(row.account);
      if (!id) continue;
      const account = accountOf(row.tool, id);
      account.plan ??= row.plan;
      account.windows.push(windowOf(row));
    }
    const week = new Date(now.getTime() - 7 * 24 * HOUR_MS).toISOString();
    for (const { tool, account } of this.#recentAccounts(week, outside)) {
      const id = connectionOf(account);
      if (id && (tool === 'claude' || tool === 'codex')) accountOf(tool, id);
    }
    const listed = [...accounts.values()]
      .sort(
        (a, b) =>
          LIMIT_TOOLS.indexOf(a.tool) - LIMIT_TOOLS.indexOf(b.tool) ||
          a.accountName.localeCompare(b.accountName),
      )
      .slice(0, MAX_LIMIT_ACCOUNTS);
    for (const account of listed)
      account.windows = account.windows
        .sort(byLength(rows, account))
        .slice(0, MAX_LIMIT_WINDOWS);
    return {
      range,
      accounts: listed,
      unreported: this.#unreported(now, outside),
      hits: this.#hits(usageBuckets(range, now)[0]?.start ?? week, names),
    };
  }

  /** The limit that stopped `runId`, the latest if several did. */
  runLimit(runId: string): RunLimit | null {
    const row = this.#db
      .select({
        tool: usageLimitHits.tool,
        window: usageLimitHits.window,
        resetsAt: usageLimitHits.resetsAt,
        minutes: usageLimits.minutes,
        label: usageLimits.label,
      })
      .from(usageLimitHitRuns)
      .innerJoin(usageLimitHits, eq(usageLimitHits.id, usageLimitHitRuns.hitId))
      .leftJoin(usageLimits, windowJoin())
      .where(eq(usageLimitHitRuns.runId, runId))
      .orderBy(desc(usageLimitHits.reachedAt))
      .limit(1)
      .get();
    if (!row) return null;
    return {
      tool: row.tool,
      window: windowName(row.tool, row.window, row.minutes, row.label),
      resetsAt: row.resetsAt,
    };
  }

  /** Claude and Codex accounts that spent tokens since `since`. */
  #recentAccounts(since: string, outside: boolean) {
    return this.#db
      .selectDistinct({ tool: usageSlices.tool, account: usageSlices.account })
      .from(usageSlices)
      .where(
        and(
          gte(usageSlices.start, since),
          inArray(usageSlices.tool, [...LIMIT_TOOLS]),
          outside ? undefined : eq(usageSlices.source, 'ariadne'),
        ),
      )
      .limit(MAX_LIMIT_ACCOUNTS * 2)
      .all();
  }

  /** What tools without limits spent over the last five hours and week. */
  #unreported(now: Date, outside: boolean): UnreportedUse[] {
    const since = (hours: number) =>
      new Date(now.getTime() - hours * HOUR_MS).toISOString();
    const spent = sql<number>`coalesce(sum(case when ${usageSlices.start} >= ${since(5)} then ${usageSlices.input} + ${usageSlices.cacheRead} + ${usageSlices.cacheWrite} + ${usageSlices.output} else 0 end), 0)`;
    const total = sql<number>`coalesce(sum(${usageSlices.input} + ${usageSlices.cacheRead} + ${usageSlices.cacheWrite} + ${usageSlices.output}), 0)`;
    const rows = this.#db
      .select({ tool: usageSlices.tool, fiveHours: spent, week: total })
      .from(usageSlices)
      .where(
        and(
          gte(usageSlices.start, since(7 * 24)),
          inArray(usageSlices.tool, [...UNREPORTED]),
          outside ? undefined : eq(usageSlices.source, 'ariadne'),
        ),
      )
      .groupBy(usageSlices.tool)
      .all();
    return UNREPORTED.flatMap((tool) => {
      const row = rows.find((found) => found.tool === tool);
      return row && row.week > 0
        ? [{ tool, fiveHours: row.fiveHours, week: row.week }]
        : [];
    });
  }

  /** Limits reached since `since`, newest first, with the runs each stopped. */
  #hits(since: string, names: AccountName): LimitHit[] {
    const rows = this.#db
      .select({
        tool: usageLimitHits.tool,
        account: usageLimitHits.account,
        window: usageLimitHits.window,
        reachedAt: usageLimitHits.reachedAt,
        resetsAt: usageLimitHits.resetsAt,
        minutes: usageLimits.minutes,
        label: usageLimits.label,
        runs: sql<number>`(select count(*) from ${usageLimitHitRuns} where ${usageLimitHitRuns.hitId} = ${usageLimitHits.id})`,
      })
      .from(usageLimitHits)
      .leftJoin(usageLimits, windowJoin())
      .where(gte(usageLimitHits.reachedAt, since))
      .orderBy(desc(usageLimitHits.reachedAt))
      .limit(MAX_LIMIT_HITS)
      .all();
    return rows.flatMap((row) => {
      const account = connectionOf(row.account);
      if (!account) return [];
      return [
        {
          tool: row.tool,
          account,
          accountName: names(account),
          window: windowName(row.tool, row.window, row.minutes, row.label),
          reachedAt: row.reachedAt,
          resetsAt: row.resetsAt,
          runs: row.runs,
        },
      ];
    });
  }
}

/** A hit's window row, for its length and label. */
function windowJoin() {
  return and(
    eq(usageLimits.tool, usageLimitHits.tool),
    eq(usageLimits.account, usageLimitHits.account),
    eq(usageLimits.window, usageLimitHits.window),
  );
}

function windowOf(row: WindowRow): LimitWindow {
  return {
    id: row.window,
    name: windowName(row.tool, row.window, row.minutes, row.label),
    usedPercent: row.usedPercent,
    resetsAt: row.resetsAt,
    status: row.status,
    asOf: row.asOf,
  };
}

/** Shortest window first, then by id: five hours before the week. */
function byLength(rows: readonly WindowRow[], account: AccountLimits) {
  const minutes = new Map(
    rows
      .filter(
        (row) => row.tool === account.tool && row.account === account.account,
      )
      .map((row) => [row.window, row.minutes ?? Number.MAX_SAFE_INTEGER]),
  );
  return (a: LimitWindow, b: LimitWindow) =>
    (minutes.get(a.id) ?? 0) - (minutes.get(b.id) ?? 0) ||
    a.id.localeCompare(b.id);
}
