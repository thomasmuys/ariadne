import {
  index,
  integer,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { conversations } from './chat-schema.ts';
import { identities } from './identities-schema.ts';
import { agentRuns, projects } from './schema.ts';

// Usage lives apart from schema.ts, which is near its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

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
    tool: text('tool', {
      enum: ['claude', 'codex', 'gemini', 'antigravity', 'copilot', 'local'],
    }).notNull(),
    /** As the tool names it; null when it did not say. */
    model: text('model'),
    /** Where the work was done: `ariadne` for runs and answers here. */
    source: text('source', { enum: ['ariadne'] })
      .notNull()
      .default('ariadne'),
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
