import {
  TASKS_BLOCK_LINK,
  TASKS_BLOCK_NODE,
  tasksBlockFilter,
  tasksBlockFromHref,
  tasksBlockHref,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { soleLink } from './sole-link.ts';

/*
 * A tasks block, both ways. In Markdown it is a link to `ariadne:tasks?…`
 * alone in its paragraph, its filter in the query, so agents see which
 * tasks it shows and can add one by writing that line.
 */

/** The block as `[Task list](ariadne:tasks?status=open&epic=<id>)`. */
export function tasksBlockMarkdown(node: Y.XmlElement): string {
  const filter = tasksBlockFilter(node.getAttributes());
  const label = filter.layout === 'board' ? 'Task board' : 'Task list';
  return `[${label}](${tasksBlockHref(filter)})`;
}

/** What may follow `ariadne:tasks`: nothing, or a query of plain words. */
const QUERY = /^(\?[\w=&%-]*)?$/;

/**
 * The block a paragraph line stands for, when it is just a link to one
 * whose every parameter is a filter field with a valid value. Anything else
 * stays text, so a sentence after a link or a mistyped filter is kept as
 * the agent wrote it instead of turning into a block that shows everything.
 */
export function tasksBlockFromLine(line: string): Y.XmlElement | undefined {
  const link = soleLink(line, TASKS_BLOCK_LINK);
  if (!link || !QUERY.test(link.rest)) return undefined;
  const filter = tasksBlockFromHref(TASKS_BLOCK_LINK + link.rest);
  if (!filter) return undefined;
  const params = new URLSearchParams(link.rest.slice(1));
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
