import {
  NeedsYouKind,
  ProjectId,
  RunHarness,
  type NeedsYouItem,
} from '@ariadne/contracts';
import { z } from 'zod';

/** Where Needs you keeps its filters between launches. */
const FILTERS_KEY = 'ariadne:needs-you-filters';

/**
 * Needs you's filters; each is `any` when off. `project` is `none` for items
 * of no project.
 */
export interface NeedsYouFilters {
  project: string;
  kind: string;
  agent: string;
}

/** The filter keys, in the order the popover and the chips show them. */
export type NeedsYouFilterKey = keyof NeedsYouFilters;

export const NO_FILTERS: NeedsYouFilters = {
  project: 'any',
  kind: 'any',
  agent: 'any',
};

/** A stored filter, or `any` for one missing or not known here. */
const filterOf = (known: z.ZodType<string>) =>
  z.union([z.literal('any'), known]).catch('any');

const Stored = z.object({
  project: filterOf(z.union([z.literal('none'), ProjectId])),
  kind: filterOf(NeedsYouKind),
  agent: filterOf(RunHarness),
});

/**
 * The filters kept from last time. Each is read on its own, so one this
 * build doesn't know is dropped alone.
 */
export function readFilters(
  storage: Pick<Storage, 'getItem'>,
): NeedsYouFilters {
  let raw: unknown;
  try {
    raw = JSON.parse(storage.getItem(FILTERS_KEY) ?? '{}');
  } catch {
    raw = {};
  }
  const parsed = Stored.safeParse(raw);
  return parsed.success ? parsed.data : { ...NO_FILTERS };
}

/** Keeps the filters for the next launch. */
export function saveFilters(
  storage: Pick<Storage, 'setItem'>,
  filters: NeedsYouFilters,
): void {
  try {
    storage.setItem(FILTERS_KEY, JSON.stringify(filters));
  } catch {
    // Not remembered, but the filters still work.
  }
}

/** Whether any filter is on. */
const isFiltered = (filters: NeedsYouFilters): boolean =>
  Object.values(filters).some((value) => value !== 'any');

/** Whether `item` passes every filter that is on. */
function passes(item: NeedsYouItem, filters: NeedsYouFilters): boolean {
  const { project, kind, agent } = filters;
  const projectId = project === 'none' ? null : project;
  if (project !== 'any' && item.projectId !== projectId) return false;
  if (kind !== 'any' && item.kind !== kind) return false;
  return agent === 'any' || item.harness === agent;
}

/** The items that pass the filters, in their order. */
export function filterItems(
  items: readonly NeedsYouItem[],
  filters: NeedsYouFilters,
): NeedsYouItem[] {
  return isFiltered(filters)
    ? items.filter((item) => passes(item, filters))
    : [...items];
}
