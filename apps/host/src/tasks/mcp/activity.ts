import {
  activityEntryText,
  MAX_ACTIVITY_PAGE,
  type TaskActivityEntry,
  type TaskComment,
} from '@ariadne/contracts';
import { z } from 'zod';
import type { TaskStore } from '../store.ts';
import { TaskRef } from './args.ts';
import { commentReader } from './comments.ts';
import { text, type ToolResult } from './text.ts';

/** What `read_task_activity` takes. */
export const ActivityInput = {
  task: TaskRef,
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_ACTIVITY_PAGE)
    .optional()
    .describe('How many entries, newest first (default 20)'),
  before: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Only entries older than this entry number, to read further back',
    ),
};
export type ActivityArgs = z.infer<z.ZodObject<typeof ActivityInput>>;

/**
 * One entry as an agent reads it: its number, when, and what happened; a
 * comment's id and words, quoted, under it.
 */
function entryLine(
  entry: TaskActivityEntry,
  read: (comment: TaskComment) => string,
): string {
  const run =
    entry.actor.kind === 'agent' && entry.actor.runId
      ? ` (run ${entry.actor.runId})`
      : '';
  const line = `- #${entry.id} ${entry.at}: ${activityEntryText(entry)}${run}`;
  const { comment } = entry;
  if (!comment) return line;
  const edited = comment.editedAt ? `, edited ${comment.editedAt}` : '';
  const words = read(comment);
  const quoted = words
    ? `\n${words
        .split('\n')
        .map((part) => `  > ${part}`)
        .join('\n')}`
    : '';
  return `${line} (comment id: ${comment.id}${edited})${quoted}`;
}

/** A task's activity, newest first, for agents and the assistant. */
export function readActivity(
  tasks: TaskStore,
  { task: ref, limit = 20, before }: ActivityArgs,
): ToolResult {
  const task = tasks.find(ref);
  const read = commentReader(tasks);
  const { entries, more } = tasks.activity.list(task.id, {
    limit,
    ...(before === undefined ? {} : { before }),
  });
  if (entries.length === 0)
    return text(
      before === undefined
        ? `${task.key} has no activity yet.`
        : `${task.key} has no older activity.`,
    );
  const last = entries.at(-1);
  const older =
    more && last
      ? `\n\nOlder entries remain: pass before: ${last.id} to read them.`
      : '';
  return text(
    `Activity of ${task.key} “${task.title}”, newest first ("You" is the user):\n${entries
      .map((entry) => entryLine(entry, read))
      .join('\n')}${older}`,
  );
}
