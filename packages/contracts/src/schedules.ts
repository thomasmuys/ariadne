import { z } from 'zod';
import { ModelId } from './models.ts';
import { NoParams } from './no-params.ts';
import { FolderPath, ProjectId } from './projects.ts';
import { RunHarness } from './connection-ids.ts';
import { RunId, RunPermissionMode, RunPrompt } from './runs.ts';

/**
 * Schedules: an agent run the host starts on its own at a set time, such as
 * "every weekday at 08:00, triage new issues". Times are in the computer's
 * own time zone, where the host runs. A time missed while the computer was
 * off starts once, at the next start.
 */

export const ScheduleId = z.uuid();
export type ScheduleId = z.infer<typeof ScheduleId>;

/** Most schedules the workspace keeps. */
export const MAX_SCHEDULES = 50;

/**
 * How often a schedule repeats:
 * - `daily`: every day.
 * - `weekdays`: Monday to Friday.
 * - `weekly`: once a week, on `weekday`.
 */
export const ScheduleRepeat = z.enum(['daily', 'weekdays', 'weekly']);
export type ScheduleRepeat = z.infer<typeof ScheduleRepeat>;

/** A day of the week, as `Date.getDay` counts it: 0 is Sunday. */
export const Weekday = z.number().int().min(0).max(6);

/** A time of day, `HH:MM` on a 24-hour clock. */
export const ScheduleTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Give a time such as 08:00.');

/** When a schedule starts its run. */
export const ScheduleWhen = z
  .object({
    repeat: ScheduleRepeat,
    /** The day for `weekly`; null otherwise. */
    weekday: Weekday.nullable(),
    time: ScheduleTime,
  })
  .refine(
    ({ repeat, weekday }) => (repeat === 'weekly') === (weekday !== null),
    'A weekly schedule needs a day; the others take none.',
  );
export type ScheduleWhen = z.infer<typeof ScheduleWhen>;

/** What a schedule starts: the fields of a new run. */
const ScheduledRun = {
  projectId: ProjectId,
  /** Null when the project links one folder: that one. */
  folder: FolderPath.nullable(),
  harness: RunHarness,
  /** Null for the harness's own default model. */
  model: ModelId.nullable(),
  permissionMode: RunPermissionMode,
  /** Adds the run to the queue, to work on a new branch, instead of starting it. */
  queue: z.boolean(),
};

export const RunSchedule = z.object({
  id: ScheduleId,
  ...ScheduledRun,
  prompt: z.string(),
  /** The first line of the prompt, shortened, as a run's title. */
  title: z.string(),
  when: ScheduleWhen,
  /** The project name while archiving holds this schedule paused. */
  archivedProject: z.string().nullable(),
  paused: z.boolean(),
  /** When it starts its next run; null while paused. */
  nextRunAt: z.iso.datetime().nullable(),
  /** The last run it started, if it has; it may since have been deleted. */
  lastRunId: RunId.nullable(),
  lastRunAt: z.iso.datetime().nullable(),
  /** Why its last run could not start, in words for the user. */
  problem: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type RunSchedule = z.infer<typeof RunSchedule>;

/** A schedule as the user sets it. */
const ScheduleFields = z.object({
  ...ScheduledRun,
  prompt: RunPrompt,
  when: ScheduleWhen,
});
export type ScheduleFields = z.input<typeof ScheduleFields>;

export const ScheduleMethods = {
  /** Every schedule, in the order they were made. */
  'schedules.list': { params: NoParams, result: z.array(RunSchedule) },
  /** Makes a schedule; its first run is at the next time it names. */
  'schedules.create': { params: ScheduleFields, result: RunSchedule },
  /** Changes a schedule; its next run moves to the next time it names. */
  'schedules.update': {
    params: ScheduleFields.extend({ id: ScheduleId }),
    result: RunSchedule,
  },
  /**
   * Pauses a schedule, or resumes it. A resumed schedule starts at its next
   * time from now; times passed while it was paused are skipped.
   */
  'schedules.setPaused': {
    params: z.object({ id: ScheduleId, paused: z.boolean() }),
    result: RunSchedule,
  },
  /** Deletes a schedule. Runs it started stay. */
  'schedules.delete': {
    params: z.object({ id: ScheduleId }),
    result: z.null(),
  },
} as const;

/** Events the host pushes about schedules. */
export const ScheduleEvents = [
  /** A schedule was made, changed, deleted or started a run. To every client. */
  z.object({
    type: z.literal('event'),
    event: z.literal('schedules.changed'),
    data: z.object({}),
  }),
] as const;
