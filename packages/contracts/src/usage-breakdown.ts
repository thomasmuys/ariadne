import { z } from 'zod';
import { ConnectionId } from './connection-ids.ts';
import { ConversationId } from './conversations.ts';
import { ProjectId } from './projects.ts';
import { RunId } from './runs.ts';
import { UsageCost } from './usage-prices.ts';
import { UsageSource } from './usage-outside.ts';
import { UsageTokens, UsageTool } from './usage.ts';

/*
 * The Usage view's filters and its Breakdown: what was spent per model,
 * project, tool, account or day, and the runs and chats that spent most.
 */

/**
 * What the Usage view counts: everything, or only one tool, project or
 * account, or only work done in Ariadne (`source`). Left out means all; a
 * project or account of null means work outside any project, or by an
 * account nobody recorded.
 */
export const UsageFilter = z.object({
  source: UsageSource.optional(),
  tool: UsageTool.optional(),
  project: ProjectId.nullable().optional(),
  account: ConnectionId.nullable().optional(),
});
export type UsageFilter = z.infer<typeof UsageFilter>;

/** What the Breakdown lists a row per. */
export const UsageBreakdownBy = z.enum([
  'model',
  'project',
  'tool',
  'account',
  'day',
  'top',
]);
export type UsageBreakdownBy = z.infer<typeof UsageBreakdownBy>;

/** Most runs and chats the Top list keeps. */
export const MAX_TOP_SESSIONS = 50;

/** Most rows any breakdown sends; the ones that spent least are left out. */
export const MAX_BREAKDOWN_ROWS = 500;

/** What a row stands for, when the app can open it. */
export const UsageOpens = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), id: ProjectId.nullable() }),
  z.object({ kind: z.literal('tool'), id: UsageTool }),
  z.object({ kind: z.literal('account'), id: ConnectionId.nullable() }),
  z.object({ kind: z.literal('run'), id: RunId }),
  z.object({ kind: z.literal('conversation'), id: ConversationId }),
]);
export type UsageOpens = z.infer<typeof UsageOpens>;

/** What a Top row is: an agent run, a chat, or a tool's own session. */
export const UsageSessionKind = z.enum(['run', 'conversation', 'session']);
export type UsageSessionKind = z.infer<typeof UsageSessionKind>;

const Name = z.string().max(500);

export const UsageBreakdownRow = z.object({
  /**
   * What the row is of: a model's name ('' when the tool did not say), a
   * project's or account's id ('' for none), a tool, a day's start, or a
   * session (`run:<id>`, `conversation:<id>`, `session:<id>`).
   */
  key: z.string().max(500),
  /** Its name as the app shows it; '' for a day, which the app writes. */
  name: Name,
  /** The tools that spent in it, the most tokens first. */
  tools: z.array(UsageTool).max(UsageTool.options.length),
  /** Runs, chats and tools' own sessions that spent in it. */
  sessions: z.number().int().nonnegative(),
  tokens: UsageTokens,
  cost: UsageCost,
  /** A Top row's kind, and the project it worked in ('' for none). */
  session: z.object({ kind: UsageSessionKind, project: Name }).optional(),
  /** What clicking the row opens; null when nothing can. */
  opens: UsageOpens.nullable(),
});
export type UsageBreakdownRow = z.infer<typeof UsageBreakdownRow>;

export const UsageBreakdown = z.object({
  by: UsageBreakdownBy,
  rows: z.array(UsageBreakdownRow).max(MAX_BREAKDOWN_ROWS),
});
export type UsageBreakdown = z.infer<typeof UsageBreakdown>;

/** One choice in a filter menu: its id (null for none) and name. */
const Choice = <T extends z.ZodType>(id: T) =>
  z.object({ id: id.nullable(), name: Name });

/**
 * What the filter menus offer: every tool, project and account that spent
 * anything over the range, whatever the filters, plus the ones chosen.
 */
export const UsageChoices = z.object({
  tools: z.array(UsageTool).max(UsageTool.options.length),
  projects: z.array(Choice(ProjectId)).max(MAX_BREAKDOWN_ROWS),
  accounts: z.array(Choice(ConnectionId)).max(MAX_BREAKDOWN_ROWS),
});
export type UsageChoices = z.infer<typeof UsageChoices>;
