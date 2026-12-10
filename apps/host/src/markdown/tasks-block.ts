import {
  TASKS_BLOCK_LINK,
  TASKS_BLOCK_NODE,
  tasksBlockFilter,
  tasksBlockFromHref,
  tasksBlockHref,
  type TasksBlockFilter,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { soleLink } from './sole-link.ts';

/*
 * A tasks block, both ways. In Markdown it is a link to `ariadne:tasks?…`
 * alone in its paragraph, its filter in the query, so agents see which
 * tasks it shows and can add one by writing that line. The block keeps its
 * label as an id, but agents know labels by name, so the link names it
 * (`label=Bug`) whenever the host can look the name up (issue #510).
 */

/** Task labels both ways, as the host knows them. */
export interface LabelNames {
  /** The label called `name`, ignoring case, if there is one. */
  idOf: (name: string) => string | undefined;
  /** A label's current name, or undefined once it is deleted. */
  nameOf: (id: string) => string | undefined;
}

/** The block as `[Task list](ariadne:tasks?status=open&label=Bug)`. */
export function tasksBlockMarkdown(
  node: Y.XmlElement,
  labels?: LabelNames,
): string {
  const filter = tasksBlockFilter(node.getAttributes());
  const text = filter.layout === 'board' ? 'Task board' : 'Task list';
  const href = tasksBlockHref(filter);
  const name = labels && labelName(filter.label, labels);
  if (name === undefined) return `[${text}](${href})`;
  const params = new URLSearchParams(href.slice(TASKS_BLOCK_LINK.length + 1));
  params.set('label', name);
  return `[${text}](${TASKS_BLOCK_LINK}?${params})`;
}

/**
 * The name to write for a block's label, when it reads back as the same
 * label: not for a deleted label, or one named like an id, `any` or `none`.
 */
function labelName(
  label: TasksBlockFilter['label'],
  labels: LabelNames,
): string | undefined {
  if (label === 'any' || label === 'none') return undefined;
  const name = labels.nameOf(label);
  if (name === undefined || isChoice(name)) return undefined;
  return labels.idOf(name) === label ? name : undefined;
}

/** Whether `value` is already a label filter (`any`, `none` or an id). */
function isChoice(value: string): boolean {
  return tasksBlockFilter({ label: value }).label === value;
}

/**
 * What may follow `ariadne:tasks`: nothing, or a query of plain words, as
 * `URLSearchParams` writes them (`+` for spaces).
 */
const QUERY = /^(\?[\w=&%.*+-]*)?$/;

/**
 * The block a paragraph line stands for, when it is just a link to one
 * whose every parameter is a filter field with a valid value. Anything else
 * stays text, so a sentence after a link or a mistyped filter is kept as
 * the agent wrote it instead of turning into a block that shows everything.
 * A label may be named instead of given by id; an unknown name stays text.
 */
export function tasksBlockFromLine(
  line: string,
  labels?: LabelNames,
): Y.XmlElement | undefined {
  const link = soleLink(line, TASKS_BLOCK_LINK);
  if (!link || !QUERY.test(link.rest)) return undefined;
  const params = new URLSearchParams(link.rest.slice(1));
  const [label, ...more] = params.getAll('label');
  if (more.length > 0) return undefined;
  if (label !== undefined && !isChoice(label)) {
    const id = labels?.idOf(label);
    if (id === undefined) return undefined;
    params.set('label', id);
  }
  const filter = tasksBlockFromHref(`${TASKS_BLOCK_LINK}?${params}`);
  if (!filter) return undefined;
  for (const [key, value] of params) {
    if (!Object.hasOwn(filter, key)) return undefined;
    if (filter[key as keyof typeof filter] !== value) return undefined;
  }
  const element = new Y.XmlElement(TASKS_BLOCK_NODE);
  for (const [key, value] of Object.entries(filter)) {
    element.setAttribute(key, value);
  }
  return element;
}
