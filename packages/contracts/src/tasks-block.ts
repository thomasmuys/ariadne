import { z } from 'zod';
import { TASK_STATUSES } from './tasks.ts';

/*
 * A tasks block: a live list or board of tasks inside a page, chosen by a
 * filter that is saved with the page. In Markdown it is a link to
 * `ariadne:tasks?…` alone in its paragraph, so agents read the filter and can
 * add a block by writing that line.
 */

/** The editor node, and the Yjs element a page stores it as. */
export const TASKS_BLOCK_NODE = 'tasksBlock';

/** What a tasks block's Markdown link points to, before its filter. */
export const TASKS_BLOCK_LINK = 'ariadne:tasks';

/** A tasks block shows its tasks as one list, or one column per status. */
export const TASKS_BLOCK_LAYOUTS = ['list', 'board'] as const;

/** `open` is every task that is not done. */
export const TASKS_BLOCK_STATUSES = ['any', 'open', ...TASK_STATUSES] as const;

/** `any`, `none` (tasks without one) or an id; never longer than an id. */
const Choice = z.union([z.literal('any'), z.literal('none'), z.uuid()]);

/**
 * Which tasks a block shows, and how. `project`, `label` and `epic` are
 * `any` or an id; `label` and `epic` can also be `none` (no label, in no
 * epic). An epic chosen shows it and the tasks inside it, as the task
 * view's epic filter does.
 */
export const TasksBlockFilter = z.object({
  layout: z.enum(TASKS_BLOCK_LAYOUTS),
  project: z.union([z.literal('any'), z.uuid()]),
  status: z.enum(TASKS_BLOCK_STATUSES),
  label: Choice,
  epic: Choice,
});
export type TasksBlockFilter = z.infer<typeof TasksBlockFilter>;

/** A block that shows every task, as a list. */
export const ALL_TASKS_BLOCK: TasksBlockFilter = {
  layout: 'list',
  project: 'any',
  status: 'any',
  label: 'any',
  epic: 'any',
};

const FIELDS = Object.keys(ALL_TASKS_BLOCK) as (keyof TasksBlockFilter)[];

/**
 * A filter from any value (a stored block's attributes, a parsed link),
 * keeping each field that is valid and showing everything for the rest.
 */
export function tasksBlockFilter(
  raw: Partial<Record<keyof TasksBlockFilter, unknown>>,
): TasksBlockFilter {
  const shape = TasksBlockFilter.shape;
  const field = <K extends keyof TasksBlockFilter>(key: K) => {
    const parsed = shape[key].safeParse(raw[key]);
    return (
      parsed.success ? parsed.data : ALL_TASKS_BLOCK[key]
    ) as TasksBlockFilter[K];
  };
  return {
    layout: field('layout'),
    project: field('project'),
    status: field('status'),
    label: field('label'),
    epic: field('epic'),
  };
}

/** The block's link, naming only what differs from showing everything. */
export function tasksBlockHref(filter: TasksBlockFilter): string {
  const params = new URLSearchParams();
  for (const key of FIELDS) {
    if (filter[key] !== ALL_TASKS_BLOCK[key]) params.set(key, filter[key]);
  }
  const query = params.toString();
  return query ? `${TASKS_BLOCK_LINK}?${query}` : TASKS_BLOCK_LINK;
}

/** Longest link read; a real one is a few hundred characters. */
const MAX_HREF = 1000;

/**
 * The filter a block's link holds, or undefined when `href` is not one.
 * Unknown parameters and invalid values are dropped, as for stored blocks.
 */
export function tasksBlockFromHref(href: string): TasksBlockFilter | undefined {
  if (href.length > MAX_HREF) return undefined;
  if (href === TASKS_BLOCK_LINK) return { ...ALL_TASKS_BLOCK };
  if (!href.startsWith(`${TASKS_BLOCK_LINK}?`)) return undefined;
  const params = new URLSearchParams(href.slice(TASKS_BLOCK_LINK.length + 1));
  const raw: Partial<Record<keyof TasksBlockFilter, string>> = {};
  for (const key of FIELDS) {
    const value = params.get(key);
    if (value !== null) raw[key] = value;
  }
  return tasksBlockFilter(raw);
}
