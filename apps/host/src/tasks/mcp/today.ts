import { localDay, type Task } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { TaskStore } from '../store.ts';
import { TaskRef } from './args.ts';
import { failure, lines, text, type ToolResult } from './text.ts';

/** Most tasks one call puts in or takes out of Today. */
export const MAX_TODAY_TASKS = 50;

const Refs = z.array(TaskRef).min(1).max(MAX_TODAY_TASKS);

const PlanInput = {
  tasks: Refs.describe('The tasks to put in Today, in this order'),
  index: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      "Where they go among the tasks already in today's list, 0 being the top; the end when left out",
    ),
};

type PlanArgs = { tasks: string[]; index?: number | undefined };

/** What the Today tools work with. */
export interface TodayTools {
  tasks: TaskStore;
  /** Who the caller is: open apps know an agent made the change. */
  origin: unknown;
  /** Turns the store's errors into failures the agent can read. */
  guard: <A>(run: (args: A) => ToolResult) => (args: A) => ToolResult;
}

/** The tasks named, each once, in the order given. */
function found(tasks: TaskStore, refs: readonly string[]): Task[] {
  const named = new Map<string, Task>();
  for (const ref of refs) {
    const task = tasks.find(ref);
    named.set(task.id, task);
  }
  return [...named.values()];
}

const keys = (shown: readonly Task[]) => shown.map((t) => t.key).join(', ');

/**
 * Tools to read and plan Today: the tasks the user chose to do today, in
 * their order, apart from due dates.
 */
export function registerTodayTools(
  server: McpServer,
  { tasks, origin, guard }: TodayTools,
): void {
  server.registerTool(
    'list_today',
    {
      title: 'List Today',
      description:
        "List the tasks the user chose to do today, in their order, done ones included, then the unfinished ones chosen on an earlier day (From yesterday), which wait for the user to keep or clear them. Today is the user's plan for the day, apart from due dates: list_tasks with due today lists what is due.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    guard(() => text(listText(tasks))),
  );

  server.registerTool(
    'plan_today',
    {
      title: 'Plan Today',
      description:
        "Put tasks in the user's Today list, in the order given, at `index` (the end when left out). Tasks already there move to that place; ones from yesterday are kept for today. Use it to plan the user's day or reorder it. Their due dates stay as they are.",
      inputSchema: PlanInput,
    },
    guard((args: PlanArgs) => {
      const named = found(tasks, args.tasks);
      tasks.today.plan(
        named.map((t) => t.id),
        { day: localDay(), index: args.index },
        origin,
      );
      return text(`Put ${keys(named)} in Today.\n\n${listText(tasks)}`);
    }),
  );

  server.registerTool(
    'remove_from_today',
    {
      title: 'Remove from Today',
      description:
        "Take tasks out of the user's Today list, from today or from yesterday. Nothing else about them changes.",
      inputSchema: { tasks: Refs.describe('The tasks to take out of Today') },
    },
    guard(({ tasks: refs }: { tasks: string[] }) => {
      const named = found(tasks, refs);
      const left = tasks.today.leave(
        named.map((t) => t.id),
        origin,
      );
      if (left.length === 0)
        return failure(
          `${keys(named)} ${named.length === 1 ? 'is' : 'are'} not in Today.`,
        );
      return text(`Took ${keys(left)} out of Today.`);
    }),
  );
}

/** Today's lists as text, with the day, since agents may not know it. */
function listText(tasks: TaskStore): string {
  const today = localDay();
  const { planned, fromYesterday } = tasks.today.lists(today);
  const parts = [
    `Today is ${today}.`,
    planned.length > 0
      ? `Today:\n${lines(tasks, planned)}`
      : 'Nothing is planned for today yet.',
  ];
  if (fromYesterday.length > 0)
    parts.push(`From yesterday (not done):\n${lines(tasks, fromYesterday)}`);
  return parts.join('\n\n');
}
