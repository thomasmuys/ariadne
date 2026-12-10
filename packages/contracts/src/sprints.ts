import { z } from 'zod';

export const SprintId = z.uuid();
export type SprintId = z.infer<typeof SprintId>;

/** A sprint's name: one line, no surrounding spaces. */
export const SprintName = z
  .string()
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Give the sprint a name.').max(60));

/** A day as `YYYY-MM-DD`, without a time or zone. */
const SprintDay = z.iso.date();

/**
 * A time box tasks are pulled into, from its first day to its last. A sprint
 * stays open until it is closed; closing it moves its unfinished tasks on.
 */
export const Sprint = z.object({
  id: SprintId,
  name: z.string(),
  startDate: SprintDay,
  endDate: SprintDay,
  /** When it was closed, or null while it is open. */
  closedAt: z.iso.datetime().nullable(),
});
export type Sprint = z.infer<typeof Sprint>;

/** The longest a sprint can run, in days. */
export const MAX_SPRINT_DAYS = 366;

const dayNumber = (day: string) => Date.parse(`${day}T12:00:00Z`) / 86_400_000;

/**
 * Why a sprint cannot run from `startDate` to `endDate`, or undefined if it
 * can. The host and the app refuse the same dates.
 */
export function sprintDatesProblem({
  startDate,
  endDate,
}: Pick<Sprint, 'startDate' | 'endDate'>): string | undefined {
  const days = dayNumber(endDate) - dayNumber(startDate) + 1;
  if (days < 1) return 'A sprint must end on or after the day it starts.';
  if (days > MAX_SPRINT_DAYS) return 'A sprint can run for a year at most.';
  return undefined;
}

/**
 * The sprint being worked on: the open sprint that starts first. One past
 * its end stays current until it is closed, and once it is closed the next
 * one is current even before its first day, so work goes on in it.
 */
export function currentSprint<T extends Sprint>(
  sprints: readonly T[],
): T | undefined {
  return openSprints(sprints)[0];
}

/** Open sprints in the order they run: by first day, then name. */
export function openSprints<T extends Sprint>(sprints: readonly T[]): T[] {
  return sprints
    .filter((sprint) => sprint.closedAt === null)
    .sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name),
    );
}

export const SprintMethods = {
  /** Every sprint, open and closed, by first day. */
  'sprints.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(Sprint),
  },
  'sprints.create': {
    params: z.object({
      name: SprintName,
      startDate: SprintDay,
      endDate: SprintDay,
    }),
    result: Sprint,
  },
  /** Renames an open sprint or changes its dates. */
  'sprints.update': {
    params: z.object({
      id: SprintId,
      name: SprintName.optional(),
      startDate: SprintDay.optional(),
      endDate: SprintDay.optional(),
    }),
    result: Sprint,
  },
  /**
   * Closes an open sprint. Its tasks that are not done move to `carryTo`, an
   * open sprint, or to the backlog (no sprint) when it is null. Done tasks
   * stay in the closed sprint. Returns the sprint and how many tasks moved.
   */
  'sprints.close': {
    params: z.object({ id: SprintId, carryTo: SprintId.nullable() }),
    result: z.object({
      sprint: Sprint,
      carried: z.number().int().nonnegative(),
    }),
  },
  /** Deletes a sprint; its tasks go back to the backlog. */
  'sprints.delete': {
    params: z.object({ id: SprintId }),
    result: z.object({ deleted: SprintId }),
  },
} as const;
