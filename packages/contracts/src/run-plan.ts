import { z } from 'zod';
import { RunId, type RunEvent } from './runs.ts';
import { MAX_TASK_TITLE_CHARS, Task, TaskTitle } from './tasks.ts';

/**
 * Turning a run's plan into tasks: a run that only read and planned ends
 * with a list of steps, and Make tasks makes one task per step, in the run's
 * project, each linked back to the run.
 */

/** Most tasks one plan makes. */
export const MAX_PLAN_ITEMS = 100;

/** Longest line read as a list item; the rest of a longer one is cut. */
const MAX_LINE_CHARS = 2000;

/** Most of a message read for its list, as long as a stored message. */
const MAX_PLAN_CHARS = 50_000;

/** Claude Code's tool that hands its plan over in plan mode (`input.plan`). */
const PLAN_TOOL = 'ExitPlanMode';

/** A list item's marker (`-`, `*`, `+`, `1.`, `1)`), an optional box, its text. */
const ITEM = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(\S.*)$/;
const FENCE = /^[ \t]*(?:```|~~~)/;

/** Columns of leading space, a tab counting as four. */
const width = (indent: string) => indent.replaceAll('\t', '    ').length;

/** An item's words as a task title: Markdown marks and links made plain. */
function plainTitle(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replaceAll('**', '')
    .replaceAll('__', '')
    .replaceAll('`', '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/:$/, '')
    .slice(0, MAX_TASK_TITLE_CHARS)
    .trim();
}

/**
 * The items of the lists in `markdown` that sit least indented, as task
 * titles, in order: a numbered plan's steps, not the details under them.
 * Lines in code blocks don't count. At most `MAX_PLAN_ITEMS`.
 */
export function planItems(markdown: string): string[] {
  const items: { indent: number; title: string }[] = [];
  let fenced = false;
  for (const line of markdown.slice(0, MAX_PLAN_CHARS).split('\n')) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = ITEM.exec(line.slice(0, MAX_LINE_CHARS));
    if (!match) continue;
    const title = plainTitle(match[2] ?? '');
    if (title) items.push({ indent: width(match[1] ?? ''), title });
  }
  const top = items.reduce(
    (least, item) => Math.min(least, item.indent),
    Number.POSITIVE_INFINITY,
  );
  return items
    .filter((item) => item.indent === top)
    .slice(0, MAX_PLAN_ITEMS)
    .map((item) => item.title);
}

/** The plan a `ExitPlanMode` call carries, or undefined if it can't be read. */
function toolPlan(input: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const plan: unknown = (parsed as Record<string, unknown>)['plan'];
    return typeof plan === 'string' ? plan : undefined;
  } catch {
    // Cut short when stored, or not JSON: there is no plan to read.
    return undefined;
  }
}

/** What an event says as the agent's own message, if it is one. */
function agentText(event: RunEvent): string | undefined {
  if (event.kind === 'text') return event.text;
  if (event.kind === 'result' && !event.isError) return event.text;
  if (event.kind === 'tool' && event.name === PLAN_TOOL)
    return toolPlan(event.input);
  return undefined;
}

/**
 * The steps of a run's plan: the list items of the agent's latest message
 * since the user last wrote that has a list, or none. `events` run oldest
 * first; the end of a run is enough.
 */
export function runPlan(events: readonly RunEvent[]): string[] {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (!event || event.kind === 'user') break;
    const text = agentText(event);
    const items = text === undefined ? [] : planItems(text);
    if (items.length > 0) return items;
  }
  return [];
}

/** A task title typed in the preview: one line, not empty. */
const PlanTitle = TaskTitle.transform((title) =>
  title.replace(/\s+/g, ' ').trim(),
).pipe(z.string().min(1, 'Give each task a title.'));

export const RunPlanMethods = {
  /**
   * Makes a task for each title, in order at the end of To do, in the run's
   * project, each linked back to the run (`Task.fromRun`). With `epic`, they
   * go inside a new epic of that name, made first. All or nothing. Answers
   * with the tasks made, the epic first.
   */
  'runs.makeTasks': {
    params: z.object({
      id: RunId,
      titles: z.array(PlanTitle).min(1).max(MAX_PLAN_ITEMS),
      epic: PlanTitle.nullable().default(null),
    }),
    result: z.object({ tasks: z.array(Task) }),
  },
} as const;
