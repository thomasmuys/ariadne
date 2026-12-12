import { TimeEntryId, trackedMs, type TimeEntry } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TaskRef } from './args.ts';
import type { PlanningTools } from './planning.ts';
import { failure, text } from './text.ts';

const Instant = z.iso.datetime({ offset: true });
const Log = {
  task: TaskRef,
  minutes: z.number().int().positive().max(525600).optional(),
  started_at: Instant.optional(),
  ended_at: Instant.optional(),
};
type LogArgs = z.infer<z.ZodObject<typeof Log>>;

function entryLine(entry: TimeEntry): string {
  return `${entry.startedAt} – ${entry.endedAt ?? 'running'} (id: ${entry.id})`;
}

function log(
  { tasks }: PlanningTools,
  { task, minutes, started_at, ended_at }: LogArgs,
) {
  if (minutes !== undefined && started_at && ended_at)
    return failure('Give minutes or both times, not all three.');
  const duration = (minutes ?? 0) * 60_000;
  const end =
    ended_at ??
    (started_at && minutes
      ? new Date(Date.parse(started_at) + duration).toISOString()
      : new Date().toISOString());
  if (!minutes && !(started_at && ended_at))
    return failure('Give minutes or both started_at and ended_at.');
  const start =
    started_at ?? new Date(Date.parse(end) - duration).toISOString();
  const target = tasks.find(task);
  const added = tasks.time.add(target.id, { startedAt: start, endedAt: end });
  return text(`Logged on ${target.key}: ${entryLine(added)}`);
}

export function registerTime(server: McpServer, tools: PlanningTools): void {
  const { tasks, guard } = tools;
  const { time } = tasks;
  server.registerTool(
    'read_time',
    {
      description:
        'Read time entries and total minutes for a task, including its running timer. Omit task to see which timer is running.',
      inputSchema: { task: TaskRef.optional() },
      annotations: { readOnlyHint: true },
    },
    guard(({ task }: { task?: string | undefined }) => {
      if (!task) {
        const current = time.running();
        return text(
          current
            ? `${current.taskKey} ${current.taskTitle}: ${entryLine(current.entry)}`
            : 'No timer running.',
        );
      }
      const target = tasks.find(task);
      const entries = time.list(target.id);
      const minutes = trackedMs(entries, new Date()) / 60_000;
      return text(
        `${target.key}: ${Number(minutes.toFixed(2))} minutes total.\n${entries.map(entryLine).join('\n') || 'No entries yet.'}`,
      );
    }),
  );
  server.registerTool(
    'start_timer',
    {
      description:
        'Start timing a task. Stops any other timer. A timer already running on this task keeps going.',
      inputSchema: { task: TaskRef },
    },
    guard(({ task }: { task: string }) => {
      const target = tasks.find(task);
      const previous = time.running();
      const entry = time.start(target.id);
      const stopped =
        previous && previous.entry.id !== entry.id
          ? `Stopped ${previous.taskKey}. `
          : '';
      return text(`${stopped}${target.key}: ${entryLine(entry)}`);
    }),
  );
  server.registerTool(
    'stop_timer',
    {
      description:
        'Stop the current timer. Pass its id from read_time or start_timer to avoid stopping a different timer.',
      inputSchema: { id: TimeEntryId.optional() },
    },
    guard(({ id }: { id?: string | undefined }) => {
      const current = time.running();
      if (id && id !== current?.entry.id)
        return failure('That timer is not running.');
      if (!current) return text('No timer running.');
      return text(
        `Stopped ${current.taskKey}: ${entryLine(time.stop(current.entry.id))}`,
      );
    }),
  );
  server.registerTool(
    'log_time',
    {
      description:
        'Log a finished stretch of time. Give minutes (ending now unless started_at or ended_at is given) or both timestamps with a time zone. Two hours is 120 minutes.',
      inputSchema: Log,
    },
    guard((input: LogArgs) => log(tools, input)),
  );
}
