import type { Project, Task, TaskLabel } from '@ariadne/contracts';
import { bulkChoices } from '../../task-selection/task-selection.ts';
import { dueText } from '../../task-fields.ts';
import { readDay } from '../../task-words/read-task-words.ts';
import type { KeyField } from '../task-key-commands.ts';

/** What a field's menu does to `subject` (`T-12`, `the 3 selected tasks`). */
export function fieldTitle(field: KeyField, subject: string): string {
  switch (field) {
    case 'status':
      return `Set the status of ${subject}`;
    case 'priority':
      return `Set the priority of ${subject}`;
    case 'due':
      return `Set the due date of ${subject}`;
    case 'label':
      return `Add or take off a label on ${subject}`;
    case 'project':
      return `Move ${subject} to a project`;
  }
}

/** One entry of a field's menu: a `changeOf` value and its words. */
export interface KeyChoice {
  value: string;
  text: string;
  /** The heading it sits under, when it has one: Add or Take off. */
  group?: string;
  /** What the one task has now: shown with a check. */
  current?: boolean;
}

export interface KeyChoicesInput {
  /** The tasks the change goes to: the focused one, or every selected one. */
  tasks: readonly Task[];
  labels: readonly TaskLabel[];
  projects: readonly Project[];
}

/** The value a field of one task has now, as its menu names it. */
function currentValue(field: KeyField, task: Task): string | undefined {
  switch (field) {
    case 'status':
      return `status:${task.status}`;
    case 'priority':
      return `priority:${task.priority}`;
    case 'project':
      return `project:${task.projectId ?? ''}`;
    case 'due':
    case 'label':
      return undefined;
  }
}

/**
 * The labels of one task, each once: picking one it has takes it off,
 * picking another puts it on.
 */
function labelToggles(task: Task, labels: readonly TaskLabel[]): KeyChoice[] {
  return labels.map((label) => {
    const on = task.labels.includes(label.id);
    return {
      value: `${on ? 'label-' : 'label+'}:${label.id}`,
      text: label.name,
      current: on,
    };
  });
}

/**
 * What a field's menu offers for `tasks`, as the bulk bar does (one parser,
 * `changeOf`, reads both). For one task its value now is marked, and each
 * label shows once, to toggle; for several, labels are offered to add and
 * to take off.
 */
export function keyChoices(
  field: KeyField,
  { tasks, labels, projects }: KeyChoicesInput,
): KeyChoice[] {
  const [only] = tasks.length === 1 ? tasks : [];
  if (field === 'label' && only) return labelToggles(only, labels);
  const now = only && currentValue(field, only);
  const offered = bulkChoices({ labels, projects })[field];
  return offered
    .filter((choice) => choice.value !== '')
    .map(({ value, text, group }) => ({
      value,
      text,
      ...(group ? { group } : {}),
      ...(value === now ? { current: true } : {}),
    }));
}

/**
 * The choices that match what was typed: each typed word starts a word of
 * the choice, in any order. In the due date's menu, typed words that match
 * no choice but name a day ("fri", "next week", "14 dec") offer that day.
 */
export function matchingChoices(
  field: KeyField,
  choices: readonly KeyChoice[],
  typed: string,
  { today, now }: { today: string; now: Date },
): KeyChoice[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = choices.filter((choice) => {
    const own = choice.text.toLowerCase().split(/\s+/);
    return words.every((word) => own.some((part) => part.startsWith(word)));
  });
  if (field !== 'due' || matching.length > 0) return matching;
  const day = readDay(typed, now);
  return day === undefined
    ? []
    : [{ value: `due:${day}`, text: `${dueText(day, today)} (${day})` }];
}
