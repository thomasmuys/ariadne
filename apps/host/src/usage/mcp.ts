import {
  UsageBreakdownBy,
  UsageRange,
  UsageSource,
  UsageTool,
  usageToolName,
  type ConnectionId,
  type ProjectId,
  type UsageFilter,
  type UsageLimits,
  type UsageSummary,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { failure, text } from '../mcp-answer.ts';
import { findProject } from '../mcp-projects.ts';
import { ProjectError, type ProjectStore } from '../projects.ts';
import { limitsWords, summaryWords, type FilterWords } from './usage-words.ts';

/**
 * What the Usage view reads, for agents and the assistant: the same
 * summary and limits its RPC methods answer, with the user's settings
 * (outside use counted or not, plan prices, account names) applied.
 */
export interface UsageReader {
  summary(params: {
    range: UsageRange;
    filter?: UsageFilter | undefined;
    by?: UsageBreakdownBy | undefined;
  }): UsageSummary;
  limits(range: UsageRange): UsageLimits;
}

/**
 * Picks work outside any project or by an unrecorded account, unless a
 * project or account has that name.
 */
const NONE = 'none';
const DEFAULT_ROWS = 20;
const MAX_ROWS = 100;

class UsageInputError extends Error {}

/** A tool by its id (`codex`) or its name in the app (`Claude Code`). */
function findTool(ref: string): UsageTool {
  const wanted = ref.trim().toLowerCase();
  const tool = UsageTool.options.find(
    (each) => each === wanted || usageToolName(each).toLowerCase() === wanted,
  );
  if (tool) return tool;
  throw new UsageInputError(
    `No tool called “${ref}”. The tools are ${UsageTool.options.map(usageToolName).join(', ')}.`,
  );
}

/**
 * An account by its connection id or its name in Settings › AI, among the
 * accounts that spent anything over the range, as the view's menu lists them.
 */
function findAccount(
  ref: string,
  choices: UsageSummary['choices']['accounts'],
): { id: ConnectionId | null; name: string } {
  const wanted = ref.trim();
  const byId = choices.find((choice) => choice.id === wanted);
  if (byId) return byId;
  const named = choices.filter(
    (choice) => choice.name.toLowerCase() === wanted.toLowerCase(),
  );
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    throw new UsageInputError(
      `${named.length} accounts are called “${wanted}” (${named.map((choice) => `id: ${choice.id ?? NONE}`).join(', ')}); pass the id of the one you mean.`,
    );
  if (wanted.toLowerCase() === NONE)
    return { id: null, name: 'no recorded account' };
  const names = choices.map((choice) => choice.name).join(', ');
  throw new UsageInputError(
    `No account called “${ref}” spent anything in this range.${names ? ` Accounts that did: ${names}.` : ''}`,
  );
}

/** A project by name, id or path; "none" (when no project has that name) for none. */
function findProjectFilter(
  projects: ProjectStore | undefined,
  ref: string,
): { id: ProjectId | null; name: string } {
  try {
    const found = findProject(projects, ref);
    return { id: found.id, name: found.name };
  } catch (error) {
    if (error instanceof ProjectError && ref.trim().toLowerCase() === NONE)
      return { id: null, name: 'no project' };
    throw error;
  }
}

/**
 * Lets agents and the assistant read AI usage as the Usage view shows it,
 * and how close each plan is to its limits. Both only read.
 */
export function registerUsageTools(
  server: McpServer,
  usage: UsageReader,
  projects: ProjectStore | undefined,
): void {
  server.registerTool(
    'usage_summary',
    {
      title: 'AI usage summary',
      description:
        'How many tokens AI work took and what it would have cost at API prices, as the Usage view shows it: the total, a line per tool (Claude Code, Codex, Gemini CLI and others), a breakdown, and this month’s use next to the plans’ prices. Counts agent runs, chats and, unless the user turned it off, use of the same tools outside Ariadne. Filter by tool, project, account or where the work was done; break down by model, project, tool, account, day, or the top runs and chats (with their ids).',
      inputSchema: {
        range: UsageRange.default('7d').describe(
          'How far back to look: 24h, 7d, 30d or 90d',
        ),
        tool: z
          .string()
          .min(1)
          .max(40)
          .optional()
          .describe('Only this tool: its name, such as Codex, or its id'),
        project: z
          .string()
          .min(1)
          .max(4096)
          .optional()
          .describe(
            'Only this project: its name, id or a full path inside one of its linked folders; "none" for work outside any project',
          ),
        account: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            'Only this account: its name in Settings › AI or its connection id; "none" for work with no recorded account',
          ),
        source: UsageSource.optional().describe(
          '"ariadne" for only work done in Ariadne, "outside" for only use outside it',
        ),
        by: UsageBreakdownBy.default('model').describe(
          'What the breakdown lists a line per; "top" lists the runs and chats that used most',
        ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_ROWS)
          .default(DEFAULT_ROWS)
          .describe('Most breakdown lines'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ range, tool, project, account, source, by, limit }) => {
      try {
        const filter: UsageFilter = {};
        const words: FilterWords = {};
        if (source) filter.source = words.source = source;
        if (tool !== undefined) {
          filter.tool = findTool(tool);
          words.tool = usageToolName(filter.tool);
        }
        if (project !== undefined) {
          const found = findProjectFilter(projects, project);
          filter.project = found.id;
          words.project = found.name;
        }
        let summary = usage.summary({ range, filter, by });
        if (account !== undefined) {
          const found = findAccount(account, summary.choices.accounts);
          filter.account = found.id;
          words.account = found.name;
          summary = usage.summary({ range, filter, by });
        }
        return text(summaryWords(summary, words, limit));
      } catch (error) {
        if (error instanceof UsageInputError || error instanceof ProjectError)
          return failure(error.message);
        throw error;
      }
    },
  );

  server.registerTool(
    'usage_limits',
    {
      title: 'AI usage limits',
      description:
        'How close each Claude Code and Codex account is to its plan’s limits (the five-hour and weekly windows), as the tools last reported them, with when each resets (UTC); the tokens tools without limits spent lately; and the limits reached over the range, with the agent runs they stopped. Check it before starting long work.',
      inputSchema: {
        range: UsageRange.default('7d').describe(
          'How far back to list limits reached: 24h, 7d, 30d or 90d',
        ),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ range }) => text(limitsWords(usage.limits(range))),
  );
}
