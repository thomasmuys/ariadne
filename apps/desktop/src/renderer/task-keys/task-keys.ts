import type { BulkTaskChange } from '@ariadne/contracts';
import type { Command } from '../commands/registry.ts';
import { isTextField } from '../dom.ts';
import { findTask, type TasksContext } from '../tasks/tasks-context.ts';
import { shownOrder } from '../task-selection/task-selection.ts';
import { didAction } from '../tips/actions.ts';
import { fieldTitle } from './parts/key-choices.ts';
import { createFieldMenus, type FieldMenus } from './parts/field-menus.ts';
import {
  FIELD_LETTERS,
  fieldOfLetter,
  KEY_FIELDS,
  keyCommandId,
  type KeyField,
} from './task-key-commands.ts';

/** A row of the list or the table, or a board card. */
const ROW = 'li.task[data-id], tr[data-id], li.task-card[data-id]';

export interface TaskKeysOptions {
  context: TasksContext;
  /** The list pane: the list, board and table, and the keys pressed there. */
  pane: HTMLElement;
  /** Makes `change` to tasks `ids` in one host call, which Ctrl+Z undoes. */
  change(change: BulkTaskChange, ids: readonly string[]): void;
  /** Selects the task, or unselects it (X). */
  toggleSelected(id: string): void;
}

export interface TaskKeys {
  /** The menu a letter key opens; it goes in the task view. */
  readonly element: HTMLElement;
  /** The commands for the task with focus, for Ctrl+K. */
  commands(): Command[];
  /** Closes the menu, for example when the view hides. */
  close(): void;
}

/** The task whose row or card holds `node`, if it is one shown in `pane`. */
function rowId(
  pane: HTMLElement,
  node: EventTarget | null,
): string | undefined {
  if (!(node instanceof Element)) return undefined;
  const row = node.closest<HTMLElement>(ROW);
  return row && pane.contains(row) ? row.dataset.id : undefined;
}

/**
 * A control that takes letters and arrows itself: a field, a picker, a
 * menu. A picker that leaves letters to the view (a row's status circle)
 * lets J and K through.
 */
function takesKeys(node: HTMLElement): boolean {
  return (
    isTextField(node) ||
    node.isContentEditable ||
    node.matches(
      'select, .picker:not([data-letters="off"]), [aria-expanded="true"]',
    )
  );
}

/** The keys that move between tasks anywhere in the list, and on a task's key. */
const STEPS: Partial<Record<string, { step: 1 | -1 }>> = {
  j: { step: 1 },
  k: { step: -1 },
};
const ARROW_STEPS: Partial<Record<string, { step: 1 | -1 }>> = {
  ArrowDown: { step: 1 },
  ArrowUp: { step: -1 },
};

/** What a key asks for: a step to another task, or a field's menu. */
type KeyAction = { step: 1 | -1 } | { field: KeyField } | undefined;

/**
 * The action of a plain key pressed on `target`. J and K move from
 * anywhere in the list, Up and Down only on a task's key (`onKey`); the
 * board moves between its cards with the arrows, J and K itself.
 */
function keyAction(event: KeyboardEvent, target: HTMLElement): KeyAction {
  if (event.shiftKey) return undefined;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const field = key.length === 1 ? fieldOfLetter(key) : undefined;
  if (field) return { field };
  if (target.closest('.task-card')) return undefined;
  const onKey = target.dataset.focusKey?.endsWith(':open') ?? false;
  return STEPS[key] ?? (onKey ? ARROW_STEPS[key] : undefined);
}

/** The Ctrl+K commands for `task` (or the selected tasks, `count`). */
function taskCommands(
  context: TasksContext,
  {
    task,
    count,
  }: { task: { id: string; key: string } | undefined; count: number },
  menus: FieldMenus,
  toggleSelected: (id: string) => void,
): Command[] {
  const subject = count > 0 ? `the ${count} selected tasks` : (task?.key ?? '');
  const fields = KEY_FIELDS.map((field): Command => ({
    id: keyCommandId(field),
    title: fieldTitle(field, subject),
    keywords: [field, 'change', 'task'],
    letter: FIELD_LETTERS[field],
    enabled: () => field !== 'label' || context.labels.length > 0,
    run: () => menus.open(field, task?.id),
  }));
  if (!task) return fields;
  const selected = context.selected.has(task.id);
  return [
    ...fields,
    {
      id: 'tasks.key.select',
      title: `${selected ? 'Unselect' : 'Select'} ${task.key}`,
      keywords: ['choose', 'mark', 'several'],
      letter: 'x',
      run: () => toggleSelected(task.id),
    },
  ];
}

/**
 * The keys that move through and change tasks in the list, board and
 * table (#818): J and K (and Up and Down on a task's key) move the focus
 * between tasks, as shown; S, P, D, L and M open a menu to set the status,
 * priority, due date, labels or project of the selected tasks, else the
 * task with focus. X (in `task-selection/`) selects it, and Enter opens it
 * as its key does. Keys typed in a field or a picker keep their meaning.
 */
export function followTaskKeys(options: TaskKeysOptions): TaskKeys {
  const { context, pane } = options;
  const menus = createFieldMenus(options);
  /**
   * The task whose row had focus last, while nothing else in the window
   * took it: the palette (a modal) leaves it, so its commands act on it.
   */
  let remembered: string | undefined;

  pane.addEventListener('focusin', (event) => {
    remembered = rowId(pane, event.target);
  });
  pane.addEventListener('focusout', (event) => {
    const to = event.relatedTarget;
    const kept =
      to instanceof Element &&
      (Boolean(to.closest('[aria-modal="true"]')) ||
        menus.menu.element.contains(to));
    if (!kept) remembered = undefined;
  });

  /** Where the keys apply: the list in front, not a field. */
  function keyTarget(event: KeyboardEvent): HTMLElement | undefined {
    const { target } = event;
    const off = context.root.hidden || pane.hidden || !pane.isConnected;
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    if (off || modified || event.defaultPrevented || event.isComposing)
      return undefined;
    // A dialog over the view (a question, the fields dialog) keeps its keys.
    if (target === document.body)
      return [...document.querySelectorAll('[aria-modal="true"]')].some(
        (box) => !box.closest('[hidden]'),
      )
        ? undefined
        : document.body;
    if (!(target instanceof HTMLElement) || !pane.contains(target))
      return undefined;
    return takesKeys(target) ? undefined : target;
  }

  /** Moves the focus `by` tasks on from `from`, or to the first or last. */
  function step(from: string | undefined, by: 1 | -1): boolean {
    const order = shownOrder(context);
    const at = from === undefined ? -1 : order.indexOf(from);
    const next =
      at < 0 ? (by > 0 ? order[0] : order.at(-1)) : (order[at + by] ?? from);
    if (next === undefined) return false;
    didAction('task-key-used');
    return context.focusKey(`${next}:open`);
  }

  document.addEventListener('keydown', (event) => {
    const target = keyTarget(event);
    const action = target && keyAction(event, target);
    if (!target || !action) return;
    const focused = rowId(pane, target);
    // A row's status circle counts as the task, as its key does.
    const onKey =
      // A task's key, or that of its copy in another label group.
      new RegExp(`^${focused}(~[^:]*)?:open$`).test(
        target.dataset.focusKey ?? '',
      ) ||
      (focused !== undefined && target.dataset.letters === 'off');
    const handled =
      'step' in action
        ? step(focused, action.step)
        : (onKey || context.selected.size > 0) &&
          menus.open(action.field, onKey ? focused : undefined);
    if (handled) event.preventDefault();
  });

  return {
    element: menus.menu.element,
    commands() {
      const hidden = context.root.hidden || pane.hidden || !pane.isConnected;
      const task = hidden ? undefined : findTask(context.tasks, remembered);
      const count = hidden ? 0 : context.selected.size;
      if (!task && count === 0) return [];
      return taskCommands(
        context,
        { task, count },
        menus,
        options.toggleSelected,
      );
    },
    close: () => menus.menu.close(),
  };
}
