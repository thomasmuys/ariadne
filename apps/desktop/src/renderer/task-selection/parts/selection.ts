import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type BulkTaskChange,
  type Project,
  type TaskLabel,
} from '@ariadne/contracts';
import type { PickerChoice } from '../../picker/choices.ts';
import { addDays } from '../../task-calendar.ts';
import { PRIORITY_LABELS } from '../../task-fields.ts';
import { STATUS_LABELS } from '../../task-moves.ts';

/** The tasks selected, and the one a Shift-click counts from. */
export interface Selected {
  ids: ReadonlySet<string>;
  anchor: string | undefined;
}

export const NOTHING: Selected = { ids: new Set(), anchor: undefined };

/** How a click was made: Ctrl (Cmd on macOS) toggles, Shift adds a range. */
export interface ClickKeys {
  toggle: boolean;
  range: boolean;
}

/**
 * The selection after a click on task `id`, with `order` the tasks as the
 * layout shows them. Ctrl toggles one task; Shift adds every task from the
 * last one clicked to this one; Shift with nothing to count from, or from a
 * task no longer shown, toggles like Ctrl.
 */
export function clicked(
  selected: Selected,
  order: readonly string[],
  id: string,
  keys: ClickKeys,
): Selected {
  const from = selected.anchor ? order.indexOf(selected.anchor) : -1;
  const to = order.indexOf(id);
  if (keys.range && from >= 0 && to >= 0) {
    const ids = new Set(selected.ids);
    const [start, end] = from < to ? [from, to] : [to, from];
    for (const task of order.slice(start, end + 1)) ids.add(task);
    return { ids, anchor: selected.anchor };
  }
  const ids = new Set(selected.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id };
}

/** Only the tasks still shown stay selected. */
export function kept(selected: Selected, order: readonly string[]): Selected {
  const shown = new Set(order);
  const ids = new Set([...selected.ids].filter((id) => shown.has(id)));
  if (ids.size === selected.ids.size) return selected;
  return {
    ids,
    anchor:
      selected.anchor && shown.has(selected.anchor)
        ? selected.anchor
        : undefined,
  };
}

/** `1 task` or `3 tasks`. */
export const tasksWord = (count: number): string =>
  `${count} ${count === 1 ? 'task' : 'tasks'}`;

/** The pickers' first choice, which names the field and changes nothing. */
const heading = (text: string): PickerChoice => ({ value: '', text });

/**
 * The choices each picker on the bar offers, as `<field>:<value>` so one
 * parser reads them all (`changeOf`).
 */
export function bulkChoices({
  labels,
  projects,
}: {
  labels: readonly TaskLabel[];
  projects: readonly Project[];
}): Record<
  'status' | 'priority' | 'due' | 'today' | 'project' | 'label',
  PickerChoice[]
> {
  return {
    status: [
      heading('Status'),
      ...TASK_STATUSES.map((s) => ({
        value: `status:${s}`,
        text: STATUS_LABELS[s],
      })),
    ],
    priority: [
      heading('Priority'),
      ...[...TASK_PRIORITIES].reverse().map((p) => ({
        value: `priority:${p}`,
        text: PRIORITY_LABELS[p],
      })),
    ],
    due: [
      heading('Due date'),
      { value: 'due:today', text: 'Today' },
      { value: 'due:tomorrow', text: 'Tomorrow' },
      { value: 'due:monday', text: 'Next Monday' },
      { value: 'due:week', text: 'In a week' },
      { value: 'due:none', text: 'No due date' },
    ],
    today: [
      heading('Today'),
      { value: 'today:on', text: 'Add to Today' },
      { value: 'today:off', text: 'Remove from Today' },
    ],
    project: [
      heading('Project'),
      { value: 'project:', text: 'No project' },
      ...projects.map((p) => ({
        value: `project:${p.id}`,
        text: `${p.icon ? `${p.icon} ` : ''}${p.name}`,
      })),
    ],
    label: [
      heading('Labels'),
      ...labels.map((l) => ({
        value: `label+:${l.id}`,
        text: l.name,
        group: 'Add',
      })),
      ...labels.map((l) => ({
        value: `label-:${l.id}`,
        text: l.name,
        group: 'Take off',
      })),
    ],
  };
}

/** The day `due:<when>` names, counted from `today`, or null for none. */
function dueDay(when: string, today: string): string | null | undefined {
  if (when === 'none') return null;
  if (when === 'today') return today;
  if (when === 'tomorrow') return addDays(today, 1);
  if (when === 'week') return addDays(today, 7);
  if (when === 'monday') {
    // getUTCDay of a plain date: 0 is Sunday. Next Monday is 1 to 7 days on.
    const day = new Date(`${today}T00:00:00Z`).getUTCDay();
    return addDays(today, (8 - day) % 7 || 7);
  }
  if (/^\d{4}-\d\d-\d\d$/.test(when)) return when;
  return undefined;
}

/** The change a picked choice (`bulkChoices`) asks for, if it is one. */
export function changeOf(
  value: string,
  today: string,
): BulkTaskChange | undefined {
  const at = value.indexOf(':');
  const kind = value.slice(0, at);
  const rest = value.slice(at + 1);
  switch (kind) {
    case 'status': {
      const status = TASK_STATUSES.find((s) => s === rest);
      return status && { field: 'status', status };
    }
    case 'priority': {
      const priority = TASK_PRIORITIES.find((p) => p === rest);
      return priority && { field: 'priority', priority };
    }
    case 'due': {
      const dueDate = dueDay(rest, today);
      return dueDate === undefined ? undefined : { field: 'dueDate', dueDate };
    }
    case 'project':
      return { field: 'project', projectId: rest || null };
    case 'today':
      return { field: 'today', on: rest === 'on', day: today };
    case 'label+':
    case 'label-':
      return { field: 'label', labelId: rest, on: kind === 'label+' };
    default:
      return undefined;
  }
}

/** What a change did, in words: `Priority set to High on 3 tasks.` */
export function changeWords(
  change: BulkTaskChange,
  count: number,
  names: { label(id: string): string; project(id: string): string },
): string {
  const on = `on ${tasksWord(count)}`;
  switch (change.field) {
    case 'status':
      return `${tasksWord(count)} moved to ${STATUS_LABELS[change.status]}.`;
    case 'priority':
      return `Priority set to ${PRIORITY_LABELS[change.priority]} ${on}.`;
    case 'dueDate':
      return change.dueDate ? `Due date set ${on}.` : `Due date cleared ${on}.`;
    case 'project':
      return change.projectId
        ? `${tasksWord(count)} moved to ${names.project(change.projectId)}.`
        : `${tasksWord(count)} taken out of their project.`;
    case 'label':
      return change.on
        ? `Label ${names.label(change.labelId)} added ${on}.`
        : `Label ${names.label(change.labelId)} taken off ${tasksWord(count)}.`;
    case 'today':
      return change.on
        ? `${tasksWord(count)} added to Today.`
        : `${tasksWord(count)} removed from Today.`;
  }
}
