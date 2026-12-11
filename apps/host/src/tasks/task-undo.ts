import {
  TaskId,
  TaskKind,
  TaskPriority,
  TaskRepeat,
  TASK_STATUSES,
  TaskStatus,
  TaskToday,
  type Task,
} from '@ariadne/contracts';
import { z } from 'zod';
import type { WorkspaceDb } from '../db/index.ts';
import type { TaskFields, TaskStore } from './store.ts';

/** The task fields a change can be taken back on, as stored on a task. */
const TrackedFields = z.object({
  title: z.string(),
  status: TaskStatus,
  position: z.number().int(),
  priority: TaskPriority,
  dueDate: z.string().nullable(),
  labels: z.array(z.string()),
  kind: TaskKind,
  parentId: TaskId.nullable(),
  projectId: z.string().nullable(),
  blockedBy: z.array(TaskId),
  repeat: TaskRepeat.nullable(),
  today: TaskToday.nullable(),
});
export type TrackedFields = z.infer<typeof TrackedFields>;
const TRACKED = TrackedFields.keyof().options;

/**
 * One task a change touched: the fields it changed, as they were before and
 * as the change left them, so undo can leave alone what changed since.
 */
export const TaskDiff = z.object({
  id: TaskId,
  before: TrackedFields.partial(),
  after: TrackedFields.partial(),
  /**
   * A moved task's place among the other tasks in its old status, which
   * undo puts it back at: positions shift when a later move spreads tasks
   * out. Older records lack it; their positions were such places.
   */
  index: z.number().int().nonnegative().optional(),
});
export type TaskDiff = z.infer<typeof TaskDiff>;

/** Equal field values; labels and repeats compare by what they hold. */
export const sameValue = (a: unknown, b: unknown): boolean =>
  typeof a === 'object' && typeof b === 'object' && a !== null && b !== null
    ? JSON.stringify(a) === JSON.stringify(b)
    : a === b;

/**
 * Each task whose fields changed between `before` and `after`, with those
 * fields before and after, in the order to put them back: by status and old
 * place, so each lands where it was. Tasks only shift as others move, so
 * only a target, or a task whose status changed, moves back.
 */
export function taskDiffs(
  before: readonly Task[],
  after: readonly Task[],
  targets: ReadonlySet<string>,
): TaskDiff[] {
  const now = new Map(after.map((t) => [t.id, t]));
  const changes: TaskDiff[] = [];
  let places: Map<string, number> | undefined;
  for (const old of before) {
    const task = now.get(old.id);
    if (!task) continue;
    const change: TaskDiff = { id: old.id, before: {}, after: {} };
    for (const key of TRACKED) {
      // A move to another status goes back to its old place in it too.
      const moved = key === 'position' && old.status !== task.status;
      if (!moved && sameValue(old[key], task[key])) continue;
      setField(change.before, key, old);
      setField(change.after, key, task);
    }
    if ('position' in change.before)
      change.index = (places ??= placesIn(before)).get(old.id);
    const shiftedOnly =
      !targets.has(old.id) &&
      Object.keys(change.before).length === 1 &&
      'position' in change.before;
    if (Object.keys(change.before).length > 0 && !shiftedOnly)
      changes.push(change);
  }
  const place = (c: TaskDiff) => [
    c.before.status ?? c.after.status ?? '',
    c.index ?? 0,
  ];
  return changes.sort((a, b) => {
    const [sa, pa] = place(a);
    const [sb, pb] = place(b);
    return String(sa).localeCompare(String(sb)) || Number(pa) - Number(pb);
  });
}

/** Each task's place among the others in its status. */
function placesIn(tasks: readonly Task[]): Map<string, number> {
  const places = new Map<string, number>();
  for (const status of TASK_STATUSES)
    tasks
      .filter((t) => t.status === status)
      .sort((a, b) => a.position - b.position)
      .forEach((t, at) => places.set(t.id, at));
  return places;
}

function setField(
  into: TaskDiff['before'],
  key: keyof TrackedFields,
  from: TrackedFields,
): void {
  (into as Record<string, unknown>)[key] = from[key];
}

/** The fields of `before` that `still` hold what the change set. */
function restoredFields(
  before: TaskDiff['before'],
  still: (key: keyof TaskDiff['before']) => boolean,
  exists: (id: string) => boolean,
): TaskFields {
  return {
    ...(still('priority') ? { priority: before.priority } : {}),
    ...(still('dueDate') ? { dueDate: before.dueDate } : {}),
    ...(still('repeat') ? { repeat: before.repeat } : {}),
    ...(still('labels') ? { labels: before.labels } : {}),
    ...(still('kind') ? { kind: before.kind } : {}),
    ...(still('parentId') ? { parentId: before.parentId } : {}),
    // A parent brings its project: going back out takes back that too.
    ...(still('projectId') ? { projectId: before.projectId } : {}),
    // A blocker deleted since stays gone.
    ...(still('blockedBy')
      ? { blockedBy: before.blockedBy?.filter(exists) }
      : {}),
  };
}

/**
 * Takes off first every blocking link the change added, on every task whose
 * blockers still are what it set, so putting the old links back cannot meet
 * a loop half undone. Returns those tasks.
 */
function unlinkAdded(
  tasks: TaskStore,
  changes: readonly TaskDiff[],
  origin: unknown,
): Set<string> {
  const relinked = new Set<string>();
  for (const { id, before, after } of changes) {
    if (!before.blockedBy || !after.blockedBy) continue;
    const now = tasks.get(id).blockedBy;
    if (!sameValue(now, after.blockedBy)) continue;
    relinked.add(id);
    const kept = now.filter((blocker) => before.blockedBy?.includes(blocker));
    if (kept.length < now.length)
      tasks.setFields(id, { blockedBy: kept }, origin);
  }
  return relinked;
}

/**
 * Puts back a task's title and its place in Today, which `setFields` does
 * not set, where they still hold what the change set.
 */
function restoreOwn(
  tasks: TaskStore,
  {
    id,
    before,
    still,
    origin,
  }: {
    id: string;
    before: TaskDiff['before'];
    still: (key: keyof TaskDiff['before']) => boolean;
    origin: unknown;
  },
): void {
  if (still('title') && before.title !== undefined)
    tasks.rename(id, before.title, origin);
}

/** What `restoreTasks` takes back. */
export interface TaskRestore {
  /** The tasks changed, in the order to put them back (`taskDiffs`). */
  changes: readonly TaskDiff[];
  /** The copies that finishing repeating tasks made. */
  copies: readonly string[];
  /** Who takes it back; that client is not told. */
  origin: unknown;
}

/**
 * Puts back each field a change made that still holds what the change set,
 * all or nothing, in the order the changes give; a task deleted since stays
 * gone. The copies finished repeating tasks left go first, unless they
 * changed since they were made.
 */
export function restoreTasks(
  { db, tasks }: { db: WorkspaceDb; tasks: TaskStore },
  { changes, copies, origin }: TaskRestore,
): void {
  const ids = new Set(tasks.list().map((t) => t.id));
  const exists = (id: string) => ids.has(id);
  tasks.hold(() =>
    db.transaction(() => {
      for (const id of copies) {
        const copy = exists(id) ? tasks.get(id) : undefined;
        // Renamed, described, moved or done since: it is the user's now.
        if (copy && copy.updatedAt === copy.createdAt) tasks.delete(id, origin);
      }
      const relinked = unlinkAdded(
        tasks,
        changes.filter((c) => exists(c.id)),
        origin,
      );
      const today: { id: string; today: TaskToday | null }[] = [];
      for (const { id, before, after, index } of changes) {
        if (!exists(id)) continue;
        const now = tasks.get(id);
        const still = <K extends keyof typeof before>(key: K) =>
          key === 'blockedBy'
            ? relinked.has(id)
            : key in before && sameValue(now[key], after[key]);
        const fields = restoredFields(before, still, exists);
        if (Object.keys(fields).length > 0) tasks.setFields(id, fields, origin);
        restoreOwn(tasks, { id, before, still, origin });
        if (still('today') && before.today !== undefined)
          today.push({ id, today: before.today });
        const status = before.status ?? now.status;
        // Moved to another status, or within its own.
        const moved =
          'status' in before ? still('status') : 'position' in before;
        if (moved)
          tasks.move(id, { status, index: index ?? before.position }, origin);
      }
      tasks.today.restore(today, origin);
    }),
  );
}
