import {
  NO_TOKENS,
  NO_USAGE,
  priceTotals,
  type PlanPrices,
  type UsageBreakdownBy,
  type UsageFilter,
  type UsageRange,
  type UsageSubject,
  type UsageSummary,
  type UsageTokens,
  type UsageTool,
  type UsageTotals,
} from '@ariadne/contracts';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { identities } from '../db/identities-schema.ts';
import { agentRuns, conversations, projects } from '../db/schema.ts';
import { usageEntries } from '../db/usage-schema.ts';
import { LimitStore } from './limits.ts';
import { PriceTable } from './price-table.ts';
import type { UsageBatch, UsageReport } from './reports.ts';
import type { AccountName } from './breakdown.ts';
import { usageSummary } from './summary.ts';

/** Who spent the tokens: the tool, as whom, where, and for what. */
export interface UsageOwner {
  tool: UsageTool;
  /** The connection it signed in with (`ConnectionId`). */
  connection: string | null;
  identityId: string | null;
  projectId: string | null;
  runId?: string | null | undefined;
  conversationId?: string | null | undefined;
}

/** One turn's usage to keep, as a run or an answer reports it. */
export interface UsageRecord extends UsageBatch {
  owner: UsageOwner;
  /** The tool's session (Codex's thread); cumulative reports count within it. */
  sessionId: string | null;
  /** The tool's id for the turn, if it gives one. */
  requestId?: string | null | undefined;
}

/** A turn a tool's log on this computer tells of, done outside Ariadne. */
export interface OutsideTurn {
  tool: Exclude<UsageTool, 'local'>;
  /** As `toISOString` writes it. */
  at: string;
  model: string | null;
  /** The connection whose sign-in folder the log is in (`ConnectionId`). */
  connection: string;
  projectId: string | null;
  sessionId: string;
  /** The turn's id, unique for the tool: a turn is kept once. */
  requestId: string;
  tokens: UsageTokens;
}

/**
 * A tool's session and one of its models, whose counts go on, or the
 * whole session (`allModels`) for a tool that counts across its models.
 */
interface SessionModel {
  tool: UsageTool;
  sessionId: string;
  model: string | null;
  allModels: boolean;
}

/**
 * A session's last count as its tool reported it, and what unfinished
 * turns since then spent, which the tool's next count may include.
 */
interface SessionCount {
  count: UsageReport;
  unfinished: UsageTokens;
}

const keyOf = ({ tool, sessionId, model, allModels }: SessionModel) =>
  JSON.stringify(allModels ? [tool, sessionId] : [tool, sessionId, model]);

/** Most sessions whose last count is kept in memory. */
const MAX_SESSIONS_KEPT = 500;

type Listener = (subject: UsageSubject, totals: UsageTotals) => void;

const TOKEN_KEYS = [
  'input',
  'cacheRead',
  'cacheWrite',
  'output',
  'reasoning',
] as const satisfies readonly (keyof UsageTokens)[];

/**
 * The tokens every agent run and assistant answer spent (`usage_entries`),
 * one row per turn and model as the tool reports it. Rows outlive the run, conversation, project and
 * identity they name: the tokens were spent all the same.
 */
export class UsageStore {
  /** The prices totals are costed at. */
  readonly prices: PriceTable;
  /** Each account's usage windows, as the tools report them. */
  readonly limits: LimitStore;
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;
  readonly #listeners = new Set<Listener>();
  readonly #spentListeners = new Set<(at: string) => void>();
  /**
   * The last count each session reported per model, so a count that
   * started over is told apart from one that goes on. After a restart the
   * session's rows stand in for it.
   */
  readonly #lastCounts = new Map<string, SessionCount>();
  /**
   * What each run's working turn has spent so far, by its tool's word
   * before the turn ends (`working`): shown in the run's totals, not kept.
   */
  readonly #working = new Map<
    string,
    { tool: UsageTool; reports: UsageReport[] }
  >();

  constructor(
    db: WorkspaceDb,
    now: () => Date = () => new Date(),
    prices: PriceTable = new PriceTable(db),
  ) {
    this.#db = db;
    this.#now = now;
    this.prices = prices;
    this.limits = new LimitStore(db, now);
  }

  /** Hears the new totals of each run or conversation that spent more. */
  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Hears when any turn's tokens are kept, whatever it was for. */
  onSpent(listener: (at: string) => void): () => void {
    this.#spentListeners.add(listener);
    return () => this.#spentListeners.delete(listener);
  }

  /**
   * What every run and answer `filter` picks spent over `range` (and the
   * use the tools' logs tell of, when `outside` is counted), with a
   * breakdown `by` model, project, tool, account or day, or the top runs
   * and chats, for the Usage view.
   */
  summary(
    {
      range,
      filter = {},
      by = 'model',
      outside = true,
      plans = {},
    }: {
      range: UsageRange;
      filter?: UsageFilter | undefined;
      by?: UsageBreakdownBy | undefined;
      /** Whether use outside Ariadne is counted (Settings › Usage). */
      outside?: boolean;
      /** Each account's plan price per month (Settings › Usage). */
      plans?: PlanPrices;
    },
    accountName: AccountName = (id) => id,
  ): UsageSummary {
    return usageSummary({
      db: this.#db,
      prices: this.prices.list(),
      range,
      filter,
      by,
      now: this.#now(),
      accountName,
      outside,
      plans,
    });
  }

  /**
   * Keeps one turn's reports. A cumulative report keeps only what is new
   * since the session's last; one that went down (the tool started its
   * count again) is kept whole. A reported turn that spent nothing new
   * leaves no row. An unfinished turn's reports are kept as they are.
   * The run's working turn, if it showed one, is counted by these now.
   */
  record(usage: UsageRecord): void {
    const owner = this.#linked(usage.owner);
    const at = this.#now().toISOString();
    const { sessionId } = usage;
    const counted = (report: UsageReport) =>
      usage.cumulative && sessionId !== null
        ? {
            tool: owner.tool,
            sessionId,
            model: report.model,
            allModels: usage.cumulative === 'session',
          }
        : undefined;
    const counts: [SessionModel, SessionCount][] = [];
    const added = this.#db.transaction(() => {
      // The tool's log of this session may have been read already: the
      // run or answer counts it here, so it is not counted twice.
      if (sessionId !== null) this.#forgetOutside(owner.tool, sessionId);
      let rows = 0;
      for (const report of usage.reports) {
        const key = counted(report);
        let spent = report;
        if (key) {
          const count = this.#sinceLast(key, report, usage.unfinished);
          spent = count.spent;
          counts.push([key, count.last]);
        }
        if (spent.reported && isNothing(spent)) continue;
        this.#db
          .insert(usageEntries)
          .values({
            at,
            tool: owner.tool,
            model: spent.model,
            identityId: owner.identityId,
            connection: owner.connection,
            projectId: owner.projectId,
            runId: owner.runId ?? null,
            conversationId: owner.conversationId ?? null,
            sessionId: usage.sessionId,
            requestId: usage.requestId ?? null,
            ...spent.tokens,
            reported: spent.reported,
            costUsd: spent.costUsd,
          })
          .run();
        rows += 1;
      }
      return rows;
    });
    // Only once stored: a failed write leaves the last counts as they were.
    for (const [key, last] of counts) this.#remember(key, last);
    const { runId } = usage.owner;
    const wasWorking = runId ? this.#working.delete(runId) : false;
    if (added === 0 && !wasWorking) return;
    this.#announce(owner);
    if (added > 0) this.announceSpent(at);
  }

  /**
   * What run `runId`'s turn has spent so far, as `tool` tells while it
   * works: shown in the run's totals until `record` keeps the turn.
   */
  working(runId: string, tool: UsageTool, reports: UsageReport[]): void {
    this.#working.delete(runId);
    this.#working.set(runId, { tool, reports });
    if (this.#working.size > MAX_SESSIONS_KEPT)
      this.#working.delete(this.#working.keys().next().value!);
    this.#announce({ runId });
  }

  /**
   * Keeps the turns the tools' logs tell of, each once, leaving out the
   * sessions Ariadne ran itself (counted as they happened). Says how many
   * were new; call `announceSpent` once they are stored.
   */
  addOutside(turns: readonly OutsideTurn[]): number {
    if (turns.length === 0) return 0;
    const insert = this.#db.$client.prepare(
      `INSERT INTO usage_entries (at, source, tool, model, connection,
         project_id, session_id, request_id, input, cache_read, cache_write,
         output, reasoning)
       VALUES (?, 'outside', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    const ariadnes = new Map<string, boolean>();
    const ranHere = (tool: UsageTool, sessionId: string) => {
      const key = JSON.stringify([tool, sessionId]);
      let ran = ariadnes.get(key);
      if (ran === undefined) {
        ran = this.#ranHere(tool, sessionId);
        ariadnes.set(key, ran);
      }
      return ran;
    };
    return this.#db.transaction(() => {
      let added = 0;
      for (const turn of turns) {
        if (ranHere(turn.tool, turn.sessionId)) continue;
        const { tokens } = turn;
        added += insert.run(
          turn.at,
          turn.tool,
          turn.model,
          turn.connection,
          turn.projectId,
          turn.sessionId,
          turn.requestId,
          tokens.input,
          tokens.cacheRead,
          tokens.cacheWrite,
          tokens.output,
          tokens.reasoning,
        ).changes;
      }
      return added;
    });
  }

  /** Tells listeners that more was spent, as of `at`. */
  announceSpent(at: string): void {
    for (const listener of this.#spentListeners) {
      try {
        listener(at);
      } catch (error) {
        console.error('[host] a usage listener failed', error);
      }
    }
  }

  /** Whether Ariadne ran a tool's session, and so counts it itself. */
  #ranHere(tool: UsageTool, sessionId: string): boolean {
    const found = this.#db.$client
      .prepare(
        `SELECT 1 FROM usage_entries
         WHERE tool = ? AND session_id = ? AND source = 'ariadne'
         UNION ALL SELECT 1 FROM agent_runs WHERE session_id = ?
         LIMIT 1`,
      )
      .get(tool, sessionId, sessionId);
    return found !== undefined;
  }

  /** Drops what the tool's log of a session Ariadne runs was read as. */
  #forgetOutside(tool: UsageTool, sessionId: string): void {
    this.#db
      .delete(usageEntries)
      .where(
        and(
          eq(usageEntries.tool, tool),
          eq(usageEntries.sessionId, sessionId),
          eq(usageEntries.source, 'outside'),
        ),
      )
      .run();
  }

  /**
   * What a run or a conversation has spent so far, a run's working turn
   * included.
   */
  totals(subject: UsageSubject): UsageTotals {
    const where =
      subject.kind === 'run'
        ? eq(usageEntries.runId, subject.id)
        : eq(usageEntries.conversationId, subject.id);
    const working =
      subject.kind === 'run' ? this.#working.get(subject.id) : undefined;
    const totals = this.#sum(where);
    const turns = (totals?.turns ?? 0) + (working?.reports.length ?? 0);
    if (!totals || turns === 0) return NO_USAGE;
    const tokens = { ...totals.tokens };
    for (const report of working?.reports ?? [])
      for (const type of TOKEN_KEYS) tokens[type] += report.tokens[type];
    return {
      ...totals,
      tokens,
      turns,
      cost: this.#cost(where, working),
    };
  }

  /**
   * What the rows `where` picks, and a working turn's reports, would have
   * cost, each model at its price.
   */
  #cost(
    where: SQL,
    working?: { tool: UsageTool; reports: UsageReport[] },
  ): UsageTotals['cost'] {
    const models = this.#db
      .select({
        tool: usageEntries.tool,
        model: usageEntries.model,
        input: sql<number>`sum(${usageEntries.input})`,
        cacheRead: sql<number>`sum(${usageEntries.cacheRead})`,
        cacheWrite: sql<number>`sum(${usageEntries.cacheWrite})`,
        output: sql<number>`sum(${usageEntries.output})`,
        reasoning: sql<number>`sum(${usageEntries.reasoning})`,
        costUsd: sql<number | null>`sum(${usageEntries.costUsd})`,
        withCost: sql<number>`count(${usageEntries.costUsd})`,
        rows: sql<number>`count(*)`,
      })
      .from(usageEntries)
      .where(where)
      .groupBy(usageEntries.tool, usageEntries.model)
      .all();
    return priceTotals(this.prices.list(), [
      ...models.map(({ tool, model, costUsd, withCost, rows, ...tokens }) => ({
        tool,
        model,
        tokens,
        // Only when the tool said what every turn cost: a part is no price.
        costUsd: withCost === rows ? costUsd : null,
      })),
      ...(working?.reports ?? []).map(({ model, tokens }) => ({
        tool: working!.tool,
        model,
        tokens,
        costUsd: null,
      })),
    ]);
  }

  #sum(where: SQL): Omit<UsageTotals, 'cost'> | undefined {
    const row = this.#db
      .select({
        input: sql<number>`coalesce(sum(${usageEntries.input}), 0)`,
        cacheRead: sql<number>`coalesce(sum(${usageEntries.cacheRead}), 0)`,
        cacheWrite: sql<number>`coalesce(sum(${usageEntries.cacheWrite}), 0)`,
        output: sql<number>`coalesce(sum(${usageEntries.output}), 0)`,
        reasoning: sql<number>`coalesce(sum(${usageEntries.reasoning}), 0)`,
        costUsd: sql<number | null>`sum(${usageEntries.costUsd})`,
        turns: sql<number>`count(*)`,
        unreported: sql<number>`coalesce(sum(not ${usageEntries.reported}), 0)`,
      })
      .from(usageEntries)
      .where(where)
      .get();
    if (!row) return undefined;
    const { costUsd, turns, unreported, ...tokens } = row;
    return { tokens, costUsd, turns, unreported };
  }

  /**
   * What `report` spent beyond what the session reported last for that
   * model, and the session's count to remember after it. An unfinished
   * turn's report is kept apart from the tool's own count, and taken off
   * the next count that goes on (never below nothing); one without tokens
   * (`reported` false) only moves its cost.
   */
  #sinceLast(
    key: SessionModel,
    report: UsageReport,
    unfinished = false,
  ): { spent: UsageReport; last: SessionCount } {
    const before = this.#lastCounts.get(keyOf(key)) ?? this.#counted(key);
    if (unfinished)
      return {
        spent: report,
        last: before
          ? { ...before, unfinished: plus(before.unfinished, report.tokens) }
          : {
              count: { ...report, tokens: NO_TOKENS },
              unfinished: report.tokens,
            },
      };
    const fresh = { count: report, unfinished: NO_TOKENS };
    if (!before) return { spent: report, last: fresh };
    const { count } = before;
    const costUsd = costSince(report.costUsd, count.costUsd);
    if (!report.reported)
      return {
        spent: { ...report, costUsd },
        last: {
          ...before,
          count: { ...count, costUsd: report.costUsd ?? count.costUsd },
        },
      };
    // Only the tool's own count tells whether it started over: an
    // estimate of an unfinished turn may be more than it counted.
    const restarted = TOKEN_KEYS.some(
      (type) => report.tokens[type] < count.tokens[type],
    );
    if (restarted) return { spent: report, last: fresh };
    const tokens = { ...report.tokens };
    for (const type of TOKEN_KEYS)
      tokens[type] = Math.max(
        0,
        tokens[type] - count.tokens[type] - before.unfinished[type],
      );
    return { spent: { ...report, tokens, costUsd }, last: fresh };
  }

  /** Remembers a session's last count, once it is stored. */
  #remember(key: SessionModel, last: SessionCount): void {
    const id = keyOf(key);
    this.#lastCounts.delete(id);
    this.#lastCounts.set(id, last);
    // Only the latest sessions: older ones fall back to their rows.
    if (this.#lastCounts.size > MAX_SESSIONS_KEPT)
      this.#lastCounts.delete(this.#lastCounts.keys().next().value!);
  }

  /** A session's count from its rows, when none is kept in memory. */
  #counted(key: SessionModel): SessionCount | undefined {
    const count = this.#spent(key);
    return count && { count, unfinished: NO_TOKENS };
  }

  /** What a session's rows say it spent on a model, or on all of them. */
  #spent({
    tool,
    sessionId,
    model,
    allModels,
  }: SessionModel): UsageReport | undefined {
    const before = this.#sum(
      and(
        eq(usageEntries.tool, tool),
        eq(usageEntries.sessionId, sessionId),
        allModels
          ? undefined
          : model === null
            ? sql`${usageEntries.model} is null`
            : eq(usageEntries.model, model),
      )!,
    );
    if (!before || before.turns === 0) return undefined;
    const { tokens, costUsd } = before;
    return { model, tokens, costUsd, reported: true };
  }

  /**
   * The owner with links only to what is still there: a run or a
   * conversation deleted while it worked keeps its usage, unlinked.
   */
  #linked(owner: UsageOwner): UsageOwner {
    const exists = (
      table:
        | typeof agentRuns
        | typeof conversations
        | typeof projects
        | typeof identities,
      id: string | null | undefined,
    ): string | null => {
      if (id === null || id === undefined) return null;
      const found = this.#db
        .select({ id: table.id })
        .from(table)
        .where(eq(table.id, id))
        .get();
      return found ? id : null;
    };
    return {
      ...owner,
      identityId: exists(identities, owner.identityId),
      projectId: exists(projects, owner.projectId),
      runId: exists(agentRuns, owner.runId),
      conversationId: exists(conversations, owner.conversationId),
    };
  }

  #announce(owner: Pick<UsageOwner, 'runId' | 'conversationId'>): void {
    const subjects: UsageSubject[] = [];
    if (owner.runId) subjects.push({ kind: 'run', id: owner.runId });
    if (owner.conversationId)
      subjects.push({ kind: 'conversation', id: owner.conversationId });
    for (const subject of subjects) {
      const totals = this.totals(subject);
      for (const listener of this.#listeners) {
        try {
          listener(subject, totals);
        } catch (error) {
          console.error('[host] a usage listener failed', error);
        }
      }
    }
  }
}

/** A session's cost so far less its cost before; all of it if it went down. */
function costSince(cost: number | null, before: number | null): number | null {
  if (cost === null) return null;
  const costBefore = before ?? 0;
  return cost >= costBefore ? cost - costBefore : cost;
}

/** Two counts of tokens added up. */
function plus(a: UsageTokens, b: UsageTokens): UsageTokens {
  const tokens = { ...a };
  for (const type of TOKEN_KEYS) tokens[type] += b[type];
  return tokens;
}

function isNothing({ tokens, costUsd }: UsageReport): boolean {
  return TOKEN_KEYS.every((key) => tokens[key] === 0) && !costUsd;
}
