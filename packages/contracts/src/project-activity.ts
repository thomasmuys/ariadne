import { z } from 'zod';
import { PageId } from './pages.ts';
import { ProjectId } from './projects.ts';
import { RunId } from './runs.ts';
import { TaskActor } from './task-activity.ts';
import { actorText } from './task-activity-text.ts';
import { TaskId, TaskKey } from './tasks.ts';

/**
 * What happened in a project, for its home's Activity feed: pages changed
 * (one entry per page, person and day, however many versions it saved),
 * tasks finished, and agent runs that ended. Who did it is a `TaskActor`:
 * the user, the assistant, or an agent (a run's names its program).
 */
export const ProjectActivityItem = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('page'),
    pageId: PageId,
    title: z.string(),
    /** How many versions it saved that day: how much was changed. */
    versions: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('task'),
    taskId: TaskId,
    key: TaskKey,
    title: z.string(),
  }),
  z.object({
    kind: z.literal('run'),
    runId: RunId,
    title: z.string(),
    status: z.enum(['done', 'failed', 'stopped', 'interrupted']),
  }),
]);
export type ProjectActivityItem = z.infer<typeof ProjectActivityItem>;

/** Where an entry sits in the feed: newest `at` first, ties by `id`. */
export const ActivityCursor = z.object({
  at: z.iso.datetime(),
  id: z.string().min(1).max(200),
});
export type ActivityCursor = z.infer<typeof ActivityCursor>;

export const ProjectActivityEntry = ActivityCursor.extend({
  actor: TaskActor,
  item: ProjectActivityItem,
});
export type ProjectActivityEntry = z.infer<typeof ProjectActivityEntry>;

/** Entries one call returns by default, and at most. */
export const PROJECT_ACTIVITY_PAGE = 30;
export const MAX_PROJECT_ACTIVITY_PAGE = 200;

/** How many days the feed shows before the user asks for older entries. */
export const RECENT_ACTIVITY_DAYS = 7;

/** Whether entry `a` comes before `b` in the feed (is newer). */
export function newerThan(a: ActivityCursor, b: ActivityCursor): boolean {
  return a.at === b.at ? a.id > b.id : a.at > b.at;
}

const RUN_VERB: Record<
  Extract<ProjectActivityItem, { kind: 'run' }>['status'],
  string
> = {
  done: 'finished',
  failed: 'failed on',
  stopped: 'was stopped on',
  interrupted: 'was cut off on',
};

/** What happened to the item, after who did it: `finished`, `changed`. */
export function activityVerb(item: ProjectActivityItem): string {
  switch (item.kind) {
    case 'page':
      return 'changed';
    case 'task':
      return 'finished';
    case 'run':
      return RUN_VERB[item.status];
  }
}

/** The item as the feed names it: a page's title, `T-4 Title`, a run's title. */
export function activityItemName(item: ProjectActivityItem): string {
  switch (item.kind) {
    case 'page':
      return item.title || 'Untitled';
    case 'task':
      return `${item.key} ${item.title || 'Untitled task'}`;
    case 'run':
      return item.title;
  }
}

/** An entry as one plain line: `You finished T-4 Fix the jump.` */
export function projectActivityText(entry: ProjectActivityEntry): string {
  return `${actorText(entry.actor)} ${activityVerb(entry.item)} ${activityItemName(entry.item)}.`;
}

export const ProjectActivityMethods = {
  /**
   * A project's activity, newest first: the latest `limit` entries, those
   * from `since` on, or those after `before` to load older ones. Page
   * changes use the client's time zone at each edit, falling back to
   * the host's local zone when no zone or fixed offset is supplied.
   */
  'projects.activity': {
    params: z.object({
      projectId: ProjectId,
      since: z.iso.datetime().optional(),
      before: ActivityCursor.optional(),
      limit: z.number().int().min(1).max(MAX_PROJECT_ACTIVITY_PAGE).optional(),
      timeZone: z.string().min(1).max(100).optional(),
      // Older clients only send the current offset east of UTC.
      utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
    }),
    result: z.object({
      entries: z.array(ProjectActivityEntry),
      /** Whether older entries are left to load, `since` aside. */
      more: z.boolean(),
    }),
  },
} as const;

/** Events the host pushes about project activity. */
export const ProjectActivityEvents = [
  /**
   * A page in the project saved a version. Task and run changes have their
   * own events (`tasks.changed`, `runs.changed`) that every client hears.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('projects.activity'),
    data: z.object({ projectId: ProjectId }),
  }),
] as const;
