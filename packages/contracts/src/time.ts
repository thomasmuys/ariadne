import { z } from 'zod';
import { TaskId, TaskKey, TaskTitle } from './tasks.ts';

export const TimeEntryId = z.uuid();
export type TimeEntryId = z.infer<typeof TimeEntryId>;

/**
 * A stretch of time spent on a task. One without an end is the running
 * timer; only one runs at a time.
 */
export const TimeEntry = z.object({
  id: TimeEntryId,
  taskId: TaskId,
  startedAt: z.iso.datetime(),
  /** When it stopped, or null while the timer runs. */
  endedAt: z.iso.datetime().nullable(),
});
export type TimeEntry = z.infer<typeof TimeEntry>;

/** The running timer, with the task it runs on. */
export const RunningTimer = z.object({
  entry: TimeEntry,
  taskKey: TaskKey,
  taskTitle: TaskTitle,
});
export type RunningTimer = z.infer<typeof RunningTimer>;

/** How far ahead of the host's clock a start may be, for clocks that differ a little. */
const CLOCK_SLACK_MS = 60_000;

/**
 * Why an entry from `startedAt` to `endedAt` cannot be stored, or undefined
 * if it can. The host and the app refuse the same entries. A typo that puts
 * the end on the next day is refused as an end in the future.
 */
export function timeEntryProblem(
  entry: { startedAt: string; endedAt: string | null },
  now: Date,
): string | undefined {
  const start = Date.parse(entry.startedAt);
  if (start > now.getTime() + CLOCK_SLACK_MS)
    return 'An entry cannot start in the future.';
  if (entry.endedAt === null) return undefined;
  const end = Date.parse(entry.endedAt);
  if (end <= start) return 'An entry must end after it starts.';
  if (end > now.getTime() + CLOCK_SLACK_MS)
    return 'An entry cannot end in the future.';
  return undefined;
}

/** How long one entry ran; a running one counts up to `now`, never below zero. */
export function entryMs(
  { startedAt, endedAt }: Pick<TimeEntry, 'startedAt' | 'endedAt'>,
  now: Date,
): number {
  const end = endedAt === null ? now.getTime() : Date.parse(endedAt);
  return Math.max(0, end - Date.parse(startedAt));
}

/**
 * Milliseconds spent across `entries`. A running one counts up to `now`, and
 * never below zero if the clock went back.
 */
export function trackedMs(entries: readonly TimeEntry[], now: Date): number {
  return entries.reduce((total, entry) => total + entryMs(entry, now), 0);
}

export const TimeMethods = {
  /** A task's time entries, newest first. */
  'timeEntries.list': {
    params: z.object({ taskId: TaskId }),
    result: z.array(TimeEntry),
  },
  /** The running timer, or null when none runs. */
  'timeEntries.running': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: RunningTimer.nullable(),
  },
  /**
   * Starts a timer on a task, stopping the one running on any other task.
   * Returns the running entry; one already running on this task stays as it is.
   */
  'timeEntries.start': {
    params: z.object({ taskId: TaskId }),
    result: TimeEntry,
  },
  /** Stops a timer. An entry that already stopped is returned as it is. */
  'timeEntries.stop': {
    params: z.object({ id: TimeEntryId }),
    result: TimeEntry,
  },
  /** Adds an entry by hand. */
  'timeEntries.add': {
    params: z.object({
      taskId: TaskId,
      startedAt: z.iso.datetime(),
      endedAt: z.iso.datetime(),
    }),
    result: TimeEntry,
  },
  /**
   * Changes an entry's start or end. Giving a running entry an end stops it;
   * an entry that stopped cannot run again.
   */
  'timeEntries.update': {
    params: z.object({
      id: TimeEntryId,
      startedAt: z.iso.datetime().optional(),
      endedAt: z.iso.datetime().optional(),
    }),
    result: TimeEntry,
  },
  'timeEntries.delete': {
    params: z.object({ id: TimeEntryId }),
    result: z.object({ deleted: TimeEntryId }),
  },
} as const;

/** Events the host pushes about time entries. */
export const TimeEvents = [
  /**
   * Time entries of these tasks were added, changed or deleted, or a timer
   * started or stopped. Sent to every client, the one that made the change
   * too: its other windows share its connection and show the timer.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('timeEntries.changed'),
    data: z.object({ taskIds: z.array(TaskId) }),
  }),
] as const;
