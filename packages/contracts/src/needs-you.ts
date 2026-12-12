import { z } from 'zod';
import { NoParams } from './no-params.ts';
import { RunHarness } from './connection-ids.ts';
import { FolderPath, ProjectId } from './projects.ts';
import { isRunLive, RunId, type AgentRun } from './runs.ts';

/**
 * Needs you (epic #898): everything that waits on the user, across all
 * projects, with one group, order and count rule. The host gathers the items
 * from their sources (runs today; plans, sign-ins, schedules and pull
 * requests later) and keeps only what is the user's own: read, snoozed, done.
 * The runs waiting badge, Home and `runs.attention` all use this rule, so
 * every count agrees.
 */

/**
 * What an item is:
 * - `permission`: an agent asks to use a tool (a command, a file edit…).
 * - `review`: a queued run's work waits for the user's review.
 * - `failed`: a run stopped on an error in the last `FAILED_RUN_DAYS`.
 */
export const NEEDS_YOU_KINDS = ['permission', 'review', 'failed'] as const;
export const NeedsYouKind = z.enum(NEEDS_YOU_KINDS);
export type NeedsYouKind = z.infer<typeof NeedsYouKind>;

/**
 * The list's groups, most urgent first: questions and permissions, plans and
 * reviews, problems that stop agents, and runs where it is the user's turn.
 */
export const NEEDS_YOU_GROUPS = [
  'questions',
  'plans',
  'problems',
  'yourTurn',
] as const;
export type NeedsYouGroup = (typeof NEEDS_YOU_GROUPS)[number];

const GROUP_OF: Record<NeedsYouKind, NeedsYouGroup> = {
  permission: 'questions',
  review: 'plans',
  failed: 'problems',
};

/** The group an item of `kind` shows in. */
export function needsYouGroup(kind: NeedsYouKind): NeedsYouGroup {
  return GROUP_OF[kind];
}

/**
 * Whether an item of `kind` waits for an answer only the user can give, so
 * Done can't clear it: a permission prompt is allowed or denied.
 */
export function needsAnswer(kind: NeedsYouKind): boolean {
  return kind === 'permission';
}

/** How long a failed run stays in Needs you unless it is fixed or done. */
export const FAILED_RUN_DAYS = 7;

/** Longest key; a key names an item across restarts. */
export const MAX_NEEDS_YOU_KEY_CHARS = 200;
export const NeedsYouKey = z.string().min(1).max(MAX_NEEDS_YOU_KEY_CHARS);
export type NeedsYouKey = z.infer<typeof NeedsYouKey>;

const ItemBase = {
  /**
   * Names the item across restarts: its source, its run and what it waits
   * on (`permission:<run>:<request>`, `review:<run>`, `failed:<run>:<when>`),
   * so a run that fails again is a new item.
   */
  key: NeedsYouKey,
  projectId: ProjectId.nullable(),
  runId: RunId.nullable(),
  /** What it is about: the run's title. */
  title: z.string(),
  /** The agent that waits, for words such as "Claude wants to use Bash". */
  harness: RunHarness.nullable(),
  /** The folder the agent works in. */
  folder: FolderPath.nullable(),
  /** Since when it has waited on the user. */
  waitingSince: z.iso.datetime(),
};

/** A tool call an agent waits to have allowed or denied. */
const PermissionDetails = z.object({
  kind: z.literal('permission'),
  requestId: z.uuid(),
  /** The tool, such as `Bash` or `Write`. */
  tool: z.string(),
  /** The tool's input as JSON, shortened when long. */
  input: z.string(),
});

const ReviewDetails = z.object({
  kind: z.literal('review'),
  /** The branch the run's work is on. */
  branch: z.string().nullable(),
});

const FailedDetails = z.object({
  kind: z.literal('failed'),
  /** Why it failed, in words for the user. */
  error: z.string().nullable(),
});

/** What a source says waits on the user, before the user's own state. */
export const NeedsYouDraft = z.discriminatedUnion('kind', [
  PermissionDetails.extend(ItemBase),
  ReviewDetails.extend(ItemBase),
  FailedDetails.extend(ItemBase),
]);
export type NeedsYouDraft = z.infer<typeof NeedsYouDraft>;

const UserState = {
  group: z.enum(NEEDS_YOU_GROUPS),
  /** Whether the user has looked at it (in Needs you or in its run). */
  read: z.boolean(),
  /** Until when it is snoozed; null when it is not. */
  snoozedUntil: z.iso.datetime().nullable(),
};

/** One thing that waits on the user, as Needs you lists it. */
export const NeedsYouItem = z.discriminatedUnion('kind', [
  PermissionDetails.extend(ItemBase).extend(UserState),
  ReviewDetails.extend(ItemBase).extend(UserState),
  FailedDetails.extend(ItemBase).extend(UserState),
]);
export type NeedsYouItem = z.infer<typeof NeedsYouItem>;

/** Whether a run's work waits for the user's review. */
export function toReview(run: Pick<AgentRun, 'status' | 'review'>): boolean {
  return (
    run.review === 'pending' &&
    run.status !== 'queued' &&
    !isRunLive(run.status)
  );
}

/**
 * What waits on the user in a run, as the run alone says: each permission
 * prompt, its work to review, or its failure if it ended in the last
 * `FAILED_RUN_DAYS` before `now`.
 */
export function runNeedsYou(run: AgentRun, now: Date): NeedsYouDraft[] {
  const base = {
    projectId: run.projectId,
    runId: run.id,
    title: run.title,
    harness: run.harness,
    folder: run.folder,
  };
  if (run.status === 'waiting')
    return run.pending.map((request) => ({
      ...base,
      kind: 'permission',
      key: `permission:${run.id}:${request.requestId}`,
      waitingSince: request.at,
      requestId: request.requestId,
      tool: request.tool,
      input: request.input,
    }));
  const since = run.endedAt ?? run.updatedAt;
  if (
    run.review === 'pending' &&
    run.status !== 'queued' &&
    !isRunLive(run.status)
  )
    return [
      {
        ...base,
        kind: 'review',
        key: `review:${run.id}`,
        waitingSince: since,
        branch: run.branch,
      },
    ];
  if (run.status === 'failed' && isRecentFailure(since, now))
    return [
      {
        ...base,
        kind: 'failed',
        key: `failed:${run.id}:${since}`,
        waitingSince: since,
        error: run.error,
      },
    ];
  return [];
}

/** The earliest failure still shown at `now`, as an ISO time. */
export function failedSince(now: Date): string {
  return new Date(now.getTime() - FAILED_RUN_DAYS * DAY_MS).toISOString();
}

const DAY_MS = 24 * 60 * 60 * 1000;

function isRecentFailure(endedAt: string, now: Date): boolean {
  return endedAt > failedSince(now);
}

/**
 * How Needs you orders items:
 * - `urgent`: by group, most urgent first, then the longest wait first.
 * - `newest`: by group, then the newest first.
 * Ties go by key, so every window and the host agree.
 */
export type NeedsYouOrder = 'urgent' | 'newest';

/** Compares two items in `order`, for `Array.sort`. */
export function compareNeedsYou(
  a: Pick<NeedsYouDraft, 'kind' | 'waitingSince' | 'key'>,
  b: Pick<NeedsYouDraft, 'kind' | 'waitingSince' | 'key'>,
  order: NeedsYouOrder = 'urgent',
): number {
  const group =
    NEEDS_YOU_GROUPS.indexOf(needsYouGroup(a.kind)) -
    NEEDS_YOU_GROUPS.indexOf(needsYouGroup(b.kind));
  if (group !== 0) return group;
  const time = a.waitingSince.localeCompare(b.waitingSince);
  if (time !== 0) return order === 'urgent' ? time : -time;
  return a.key.localeCompare(b.key);
}

/** Whether an item is snoozed at `now`. */
export function isSnoozed(
  item: Pick<NeedsYouItem, 'snoozedUntil'>,
  now: Date,
): boolean {
  return item.snoozedUntil !== null && item.snoozedUntil > now.toISOString();
}

/**
 * The count every view shows: the items that wait on the user now, read or
 * not, leaving out snoozed ones.
 */
export function needsYouCount(
  items: readonly Pick<NeedsYouItem, 'snoozedUntil'>[],
  now: Date,
): number {
  return items.filter((item) => !isSnoozed(item, now)).length;
}

/**
 * The same count for each project that has something waiting, for the
 * dots on the rail's project tiles. Items of no project are left out.
 */
export function needsYouByProject(
  items: readonly Pick<NeedsYouItem, 'snoozedUntil' | 'projectId'>[],
  now: Date,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items)
    if (item.projectId !== null && !isSnoozed(item, now))
      counts[item.projectId] = (counts[item.projectId] ?? 0) + 1;
  return counts;
}

/** What waits on the user, in all and per project (`needsYouByProject`). */
export const NeedsYouCounts = z.object({
  count: z.number().int().nonnegative(),
  byProject: z.record(ProjectId, z.number().int().positive()),
});
export type NeedsYouCounts = z.infer<typeof NeedsYouCounts>;

/** Most items `needsYou.list` returns; the count still counts them all. */
export const MAX_NEEDS_YOU_ITEMS = 5000;

/** Most keys one call marks read or done. */
export const MAX_NEEDS_YOU_KEYS = 5000;

/** Most history entries one `needsYou.history` returns. */
export const MAX_NEEDS_YOU_HISTORY = 200;

/**
 * How an item left Needs you:
 * - `answered`: the user answered it from Needs you.
 * - `done`: the user marked it done.
 * - `resolved`: it left on its own: answered in the run, decided there, the
 *   run went on or stopped.
 */
export const NeedsYouOutcome = z.enum(['answered', 'done', 'resolved']);
export type NeedsYouOutcome = z.infer<typeof NeedsYouOutcome>;

/** One item that left Needs you, kept for `NEEDS_YOU_HISTORY_DAYS`. */
export const NeedsYouHistoryEntry = z.object({
  id: z.number().int().positive(),
  key: NeedsYouKey,
  kind: NeedsYouKind,
  projectId: ProjectId.nullable(),
  runId: RunId.nullable(),
  title: z.string(),
  outcome: NeedsYouOutcome,
  /** What the user answered, such as `Allowed` or `Denied: use the emulator`. */
  answer: z.string().nullable(),
  waitingSince: z.iso.datetime(),
  leftAt: z.iso.datetime(),
});
export type NeedsYouHistoryEntry = z.infer<typeof NeedsYouHistoryEntry>;

/** How long Done keeps what left Needs you. */
export const NEEDS_YOU_HISTORY_DAYS = 90;

/** An answer to an item that waits for one. */
export const NeedsYouAnswer = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('permission'),
    allow: z.boolean(),
    /** Told to the agent with a denial, so it can do something else. */
    message: z.string().max(10_000).optional(),
  }),
]);
export type NeedsYouAnswer = z.infer<typeof NeedsYouAnswer>;

export const NeedsYouMethods = {
  /**
   * What waits on the user, in `order`, snoozed items too (with their time),
   * and the count every view shows. At most `MAX_NEEDS_YOU_ITEMS`.
   */
  'needsYou.list': {
    params: z
      .object({ order: z.enum(['urgent', 'newest']).default('urgent') })
      .default({ order: 'urgent' }),
    result: z.object({
      items: z.array(NeedsYouItem).max(MAX_NEEDS_YOU_ITEMS),
      count: z.number().int().nonnegative(),
    }),
  },
  /** Only the counts, for the rail's badge and its project tiles' dots. */
  'needsYou.count': {
    params: NoParams,
    result: NeedsYouCounts,
  },
  /**
   * Answers an item through the same code as answering in its run. False
   * when it no longer waited (answered elsewhere, or the run moved on).
   */
  'needsYou.answer': {
    params: z.object({ key: NeedsYouKey, answer: NeedsYouAnswer }),
    result: z.object({ answered: z.boolean() }),
  },
  /**
   * Marks items read or unread: those named, or every item of a run (the
   * user opened it). Items no longer waiting are skipped.
   */
  'needsYou.markRead': {
    params: z.union([
      z.object({
        keys: z.array(NeedsYouKey).min(1).max(MAX_NEEDS_YOU_KEYS),
        read: z.boolean().default(true),
      }),
      z.object({ runId: RunId, read: z.boolean().default(true) }),
    ]),
    result: z.object({ changed: z.number().int().nonnegative() }),
  },
  /**
   * Marks items done: they leave Needs you for its history. Refuses items
   * that wait for an answer (`needsAnswer`); skips those no longer waiting
   * or done already. `keys` are those it marked, for Undo.
   */
  'needsYou.done': {
    params: z.object({
      keys: z.array(NeedsYouKey).min(1).max(MAX_NEEDS_YOU_KEYS),
    }),
    result: z.object({
      done: z.number().int().nonnegative(),
      keys: z.array(NeedsYouKey).max(MAX_NEEDS_YOU_KEYS),
    }),
  },
  /**
   * Undoes Done: items marked done that still wait come back, and their
   * history entries go. Skips items not done or no longer waiting.
   */
  'needsYou.undone': {
    params: z.object({
      keys: z.array(NeedsYouKey).min(1).max(MAX_NEEDS_YOU_KEYS),
    }),
    result: z.object({ undone: z.number().int().nonnegative() }),
  },
  /** What left Needs you, newest first; `before` (an id) pages back. */
  'needsYou.history': {
    params: z
      .object({
        before: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(MAX_NEEDS_YOU_HISTORY).default(50),
      })
      .default({ limit: 50 }),
    result: z.object({
      entries: z.array(NeedsYouHistoryEntry).max(MAX_NEEDS_YOU_HISTORY),
      more: z.boolean(),
    }),
  },
} as const;

/** Events the host pushes about Needs you. */
export const NeedsYouEvents = [
  /**
   * What waits on the user changed: an item came or left, or was read,
   * snoozed or done, here or in another window. Sent to every client with
   * the new counts; a list loads again.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('needsYou.changed'),
    data: NeedsYouCounts,
  }),
] as const;
