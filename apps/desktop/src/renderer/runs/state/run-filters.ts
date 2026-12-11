import {
  ConnectionId,
  ProjectId,
  RunState,
  type RunFilter,
} from '@ariadne/contracts';
import { z } from 'zod';

/** Where the runs list keeps its filters and words between launches. */
export const RUN_FILTERS_KEY = 'ariadne:run-filters';

/** How long ago runs started, as the When filter offers it. */
export const RunWhen = z.enum(['today', 'week', 'month']);
export type RunWhen = z.infer<typeof RunWhen>;

/**
 * The runs list's filters; each is `any` when off. `project` is `none` for
 * runs of no project, and only counts while the sidebar shows All
 * projects: a chosen project already narrows the list.
 */
export interface RunListFilters {
  project: string;
  agent: string;
  state: string;
  when: string;
}

/** The filter keys, in the order the popover and the chips show them. */
export type RunFilterKey = keyof RunListFilters;

export const NO_RUN_FILTERS: RunListFilters = {
  project: 'any',
  agent: 'any',
  state: 'any',
  when: 'any',
};

/** What the list shows: its filters and the words in its search box. */
export interface RunListQuery {
  filters: RunListFilters;
  words: string;
}

/** Words the State filter offers for each state, as the badges say them. */
export const RUN_STATE_LABELS: Record<RunState, string> = {
  working: 'Working',
  waiting: 'Needs your answer',
  review: 'To review',
  queued: 'Queued',
  done: 'Done',
  failed: 'Failed',
};

export const RUN_WHEN_LABELS: Record<RunWhen, string> = {
  today: 'Started today',
  week: 'Past 7 days',
  month: 'Past 30 days',
};

/** A stored filter, or `any` for one missing or not known here. */
const filterOf = (known: z.ZodType<string>) =>
  z.union([z.literal('any'), known]).catch('any');

const Stored = z.object({
  project: filterOf(z.union([z.literal('none'), ProjectId])),
  agent: filterOf(ConnectionId),
  state: filterOf(RunState),
  when: filterOf(RunWhen),
  words: z.string().max(500).catch(''),
});

/**
 * The filters and words kept from last time. Each field is read on its own,
 * so one this build doesn't know (an agent removed since) is dropped alone.
 */
export function readRunQuery(storage: Pick<Storage, 'getItem'>): RunListQuery {
  let raw: unknown;
  try {
    raw = JSON.parse(storage.getItem(RUN_FILTERS_KEY) ?? '{}');
  } catch {
    raw = {};
  }
  const parsed = Stored.safeParse(raw);
  if (!parsed.success) return { filters: { ...NO_RUN_FILTERS }, words: '' };
  const { words, ...filters } = parsed.data;
  return { filters, words };
}

/** Keeps the filters and words for the next launch. */
export function saveRunQuery(
  storage: Pick<Storage, 'setItem'>,
  { filters, words }: RunListQuery,
): void {
  try {
    storage.setItem(RUN_FILTERS_KEY, JSON.stringify({ ...filters, words }));
  } catch {
    // Not remembered, but the filters still work.
  }
}

/** Whether any filter is on; the words are apart. */
export const isFiltered = (filters: RunListFilters): boolean =>
  Object.values(filters).some((value) => value !== 'any');

/** The filters with the project off while the sidebar narrows to one. */
export function inUse(
  filters: RunListFilters,
  selectedProject: string | undefined,
): RunListFilters {
  return selectedProject === undefined
    ? filters
    : { ...filters, project: 'any' };
}

/** When runs of `when` started at the earliest, from the start of a day. */
export function whenStart(when: RunWhen, now: Date): Date {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const days = { today: 0, week: 6, month: 29 }[when];
  start.setDate(start.getDate() - days);
  return start;
}

/**
 * The list's filters as contracts' `RunFilter`, which `runPasses` checks
 * and the host searches by. The sidebar's project wins over the filter's.
 */
export function toRunFilter(
  filters: RunListFilters,
  { now, selectedProject }: { now: Date; selectedProject: string | undefined },
): RunFilter {
  const { project, agent, state, when } = inUse(filters, selectedProject);
  const projectId =
    selectedProject ??
    (project === 'any' ? undefined : project === 'none' ? null : project);
  const parsedAgent = ConnectionId.safeParse(agent);
  const parsedState = RunState.safeParse(state);
  const parsedWhen = RunWhen.safeParse(when);
  return {
    ...(projectId === undefined ? {} : { projectId }),
    ...(parsedAgent.success ? { connection: parsedAgent.data } : {}),
    ...(parsedState.success ? { state: parsedState.data } : {}),
    ...(parsedWhen.success
      ? { after: whenStart(parsedWhen.data, now).toISOString() }
      : {}),
  };
}
