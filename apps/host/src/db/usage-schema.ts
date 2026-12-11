import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { conversations } from './chat-schema.ts';
import { identities } from './identities-schema.ts';
import { agentRuns, projects } from './schema.ts';

// Usage lives apart from schema.ts, which is near its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/** The tools that spend tokens (`UsageTool`). */
const TOOLS = [
  'claude',
  'codex',
  'gemini',
  'antigravity',
  'copilot',
  'local',
] as const;

/**
 * Where the work was done (`UsageSource`): in Ariadne, or outside it, as
 * the tools' own logs on this computer tell (`usage/outside/`).
 */
const SOURCES = ['ariadne', 'outside'] as const;

/**
 * Tokens spent, one row per reported turn and model (`usage/store.ts`): by which tool
 * (`UsageTool`) and model, as whom (identity and connection), in which
 * project, for which run or conversation. Deleting the run, conversation,
 * project or identity keeps the row, since the tokens were spent, and
 * drops only the link. `session_id` and `request_id` are the tool's own,
 * so usage read later from the tools' logs can skip what is already here.
 * Never any text of the work itself.
 */
export const usageEntries = sqliteTable(
  'usage_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: text('at').notNull(),
    tool: text('tool', { enum: TOOLS }).notNull(),
    /** As the tool names it; null when it did not say. */
    model: text('model'),
    /**
     * Where the work was done: `ariadne` for runs and answers here,
     * `outside` for what the tools' logs say was done elsewhere.
     */
    source: text('source', { enum: SOURCES }).notNull().default('ariadne'),
    identityId: text('identity_id').references(() => identities.id, {
      onDelete: 'set null',
    }),
    /** The connection it signed in with (`ConnectionId`). */
    connection: text('connection'),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    runId: text('run_id').references(() => agentRuns.id, {
      onDelete: 'set null',
    }),
    conversationId: text('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    sessionId: text('session_id'),
    requestId: text('request_id'),
    input: integer('input').notNull().default(0),
    cacheRead: integer('cache_read').notNull().default(0),
    cacheWrite: integer('cache_write').notNull().default(0),
    output: integer('output').notNull().default(0),
    reasoning: integer('reasoning').notNull().default(0),
    /** False when the tool did not say how many tokens the turn took. */
    reported: integer('reported', { mode: 'boolean' }).notNull().default(true),
    /** What the tool said the turn cost at API prices, if it did. */
    costUsd: real('cost_usd'),
  },
  (table) => [
    index('usage_entries_at').on(table.at),
    index('usage_entries_run').on(table.runId),
    index('usage_entries_conversation').on(table.conversationId),
    index('usage_entries_session').on(table.tool, table.sessionId, table.model),
    // A log's turn is read once, however often its file is read again.
    uniqueIndex('usage_entries_outside')
      .on(table.tool, table.requestId)
      .where(sql`${table.source} = 'outside'`),
  ],
);

/**
 * The newest price table the host downloaded (`usage/price-table.ts`), in
 * Ariadne's short form, and how the last try to get one went. One row per
 * source; only `litellm` so far. Until a download works, the table that
 * came with the app is used, and `models` is null.
 */
export const usagePrices = sqliteTable('usage_prices', {
  source: text('source').primaryKey(),
  /** When the table in `models` was downloaded. */
  fetchedAt: text('fetched_at'),
  /** Model names to prices (`PriceEntries`), as JSON. */
  models: text('models'),
  /** When the host last tried to download one. */
  checkedAt: text('checked_at'),
  /** Why that try failed; null when it worked. */
  error: text('error'),
});

/**
 * The columns `usage_slices` and `usage_session_slices` sum, and what
 * they are summed by besides the quarter: tool, model, project and
 * account, so the Usage view filters and breaks down by any of them.
 */
const sliceColumns = () => ({
  /** The quarter's start, as `toISOString` writes it. */
  start: text('start').notNull(),
  /** Where the work was done, so imported use can be left out. */
  source: text('source', { enum: SOURCES }).notNull().default('ariadne'),
  tool: text('tool', { enum: TOOLS }).notNull(),
  /** As the tool names it; '' when it did not say. */
  model: text('model').notNull(),
  /** The project's id; '' for work outside a project. */
  project: text('project').notNull().default(''),
  /** The connection it signed in with (`ConnectionId`); '' when unknown. */
  account: text('account').notNull().default(''),
  input: integer('input').notNull().default(0),
  cacheRead: integer('cache_read').notNull().default(0),
  cacheWrite: integer('cache_write').notNull().default(0),
  output: integer('output').notNull().default(0),
  reasoning: integer('reasoning').notNull().default(0),
  /** What the tools said their turns cost, where they said. */
  costUsd: real('cost_usd'),
  /** Turns that said what they cost. */
  withCost: integer('with_cost').notNull().default(0),
  turns: integer('turns').notNull().default(0),
});

/**
 * `usage_entries` summed per quarter of an hour, source, tool, model,
 * project and account, so the Usage view sums a few thousand rows over 90
 * days instead of every entry (`usage/summary.ts`). Triggers on
 * `usage_entries` keep it in step (migration 0094): `usage_slices_add`
 * adds each new entry, and `usage_slices_drop` takes out one deleted
 * (imported use of a session Ariadne turns out to have run). Entries are
 * never changed, and `at` is always as `toISOString` writes it (UTC, with
 * milliseconds), which the triggers cut into quarters. A quarter of an
 * hour, since every time zone's midnight falls on one. Rows keep the
 * project's id after the project is deleted: the tokens were spent all
 * the same.
 */
export const usageSlices = sqliteTable(
  'usage_slices',
  sliceColumns(),
  (table) => [
    primaryKey({
      columns: [
        table.start,
        table.source,
        table.tool,
        table.model,
        table.project,
        table.account,
      ],
    }),
  ],
);

/**
 * The same sums per session too, so the Usage view counts sessions and
 * finds the runs and chats that spent most without reading every entry. A
 * session is a run (`run:<id>`), a conversation (`conversation:<id>`), or
 * else the tool's own session (`session:<id>`). Kept by the
 * `usage_slices_add` and `usage_slices_drop` triggers too (migration 0094).
 */
export const usageSessionSlices = sqliteTable(
  'usage_session_slices',
  { ...sliceColumns(), session: text('session').notNull() },
  (table) => [
    primaryKey({
      columns: [
        table.start,
        table.source,
        table.tool,
        table.session,
        table.model,
        table.project,
        table.account,
      ],
    }),
  ],
);

/**
 * How far Ariadne has read each log file the tools keep on this computer
 * (`usage/outside/`), so the next read starts where the last one ended.
 * `state` is what the reader needs to go on mid-file (Codex's session,
 * folder, model and last count), as JSON. Never any text of the work.
 */
export const usageImportFiles = sqliteTable('usage_import_files', {
  path: text('path').primaryKey(),
  /** Bytes read so far: always the end of a whole line. */
  offset: integer('offset').notNull().default(0),
  /** The file's size and change time when it was last read. */
  size: integer('size').notNull().default(0),
  mtimeMs: real('mtime_ms').notNull().default(0),
  state: text('state'),
  /** Lines that could not be read, or were too long to. */
  skipped: integer('skipped').notNull().default(0),
});

/** The tools that report their plan's limits (`LimitTool`). */
const LIMIT_TOOLS = ['claude', 'codex'] as const;

/**
 * Each account's usage windows as its tool last reported them
 * (`usage/limits.ts`): Claude Code with every run and answer, Codex while
 * it runs and when the Usage view asks. One row per tool, connection and
 * window; a report changes only the windows it names. Never credentials:
 * only what the tools say.
 */
export const usageLimits = sqliteTable(
  'usage_limits',
  {
    tool: text('tool', { enum: LIMIT_TOOLS }).notNull(),
    /** The connection it signs in with (`ConnectionId`). */
    account: text('account').notNull(),
    /** The tool's own id for the window, such as `five_hour`. */
    window: text('window').notNull(),
    /** How long the window is, in minutes, when the tool says. */
    minutes: integer('minutes'),
    /** The tool's name for a limit of its own, such as a model's. */
    label: text('label'),
    usedPercent: real('used_percent'),
    resetsAt: text('resets_at'),
    /** `LimitStatus`. */
    status: text('status', { enum: ['allowed', 'warning', 'reached'] })
      .notNull()
      .default('allowed'),
    /** The account's plan, as the tool names it, when it does. */
    plan: text('plan'),
    asOf: text('as_of').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tool, table.account, table.window] }),
  ],
);

/**
 * Times a window's limit was reached: one row per window until it resets,
 * however often the tool says so meanwhile.
 */
export const usageLimitHits = sqliteTable(
  'usage_limit_hits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tool: text('tool', { enum: LIMIT_TOOLS }).notNull(),
    account: text('account').notNull(),
    window: text('window').notNull(),
    reachedAt: text('reached_at').notNull(),
    resetsAt: text('resets_at'),
  },
  (table) => [
    index('usage_limit_hits_reached').on(table.reachedAt),
    index('usage_limit_hits_window').on(
      table.tool,
      table.account,
      table.window,
    ),
  ],
);

/** The agent runs each reached limit stopped. */
export const usageLimitHitRuns = sqliteTable(
  'usage_limit_hit_runs',
  {
    hitId: integer('hit_id')
      .notNull()
      .references(() => usageLimitHits.id, { onDelete: 'cascade' }),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.hitId, table.runId] }),
    index('usage_limit_hit_runs_run').on(table.runId),
  ],
);
