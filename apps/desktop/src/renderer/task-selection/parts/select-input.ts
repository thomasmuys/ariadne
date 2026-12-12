import { MAX_BULK_TASKS } from '@ariadne/contracts';
import { isTextField } from '../../dom.ts';
import { clicked, NOTHING, tasksWord, type Selected } from './selection.ts';

/** A row of the list or the table, or a board card. */
const ROW = 'li.task[data-id], tr[data-id], li.task-card[data-id]';

export interface SelectInputOptions {
  /** The list pane: its rows, and the keys pressed in it. */
  pane: HTMLElement;
  /** The task view, hidden when another view shows. */
  root: HTMLElement;
  /** The tasks the layout shows, in order; empty where none can be selected. */
  order(): string[];
  selected(): Selected;
  select(next: Selected): void;
  /** Undoes the last change, if it can; says whether it will. */
  undo(): boolean;
  announce(text: string): void;
}

const withCommand = (event: KeyboardEvent | MouseEvent) =>
  event.ctrlKey || event.metaKey;

/** Shift+Space or X, on a task's key or card: select it, or unselect it. */
const isSelectKey = (event: KeyboardEvent) =>
  !withCommand(event) &&
  !event.altKey &&
  ((event.key === ' ' && event.shiftKey) ||
    (event.key.toLowerCase() === 'x' && !event.shiftKey));

/**
 * Selects every task shown, as many as the host changes at once, and says
 * so; false when none show.
 */
export function selectEvery(
  options: Pick<SelectInputOptions, 'order' | 'select' | 'announce'>,
): boolean {
  const order = options.order();
  if (order.length === 0) return false;
  const taken = order.slice(0, MAX_BULK_TASKS);
  options.select({ ids: new Set(taken), anchor: undefined });
  options.announce(
    taken.length < order.length
      ? `The first ${tasksWord(taken.length)} selected: change the rest after them.`
      : `${tasksWord(taken.length)} selected.`,
  );
  return true;
}

/**
 * Follows the clicks and keys that select tasks: Ctrl-click (Cmd-click)
 * picks one more, Shift-click a range, Shift+Space the focused task's key or
 * card (or X), Ctrl+A every task shown, Escape none and Ctrl+Z undoes the last
 * change. Keys typed in a field keep their usual meaning there.
 */
export function followSelectInput(options: SelectInputOptions): void {
  const { pane } = options;

  /** The task row an event landed on, if tasks can be selected. */
  function rowOf(target: EventTarget | null): string | undefined {
    if (!(target instanceof Element)) return undefined;
    // In a title being edited, Shift-click extends the text selection.
    if (isTextField(target) && target === document.activeElement)
      return undefined;
    const row = target.closest<HTMLElement>(ROW);
    if (!row || !pane.contains(row)) return undefined;
    const id = row.dataset.id;
    return id !== undefined && options.order().includes(id) ? id : undefined;
  }

  const pickAt = (id: string, keys: { toggle: boolean; range: boolean }) =>
    options.select(clicked(options.selected(), options.order(), id, keys));

  // A modified click selects instead of what the row would do: no focus,
  // no text selection, no drag, no checkbox ticked, no task opened.
  pane.addEventListener(
    'mousedown',
    (event) => {
      if ((withCommand(event) || event.shiftKey) && rowOf(event.target))
        event.preventDefault();
    },
    true,
  );
  pane.addEventListener(
    'click',
    (event) => {
      if (!withCommand(event) && !event.shiftKey) return;
      const id = rowOf(event.target);
      if (id === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      pickAt(id, {
        toggle: withCommand(event),
        range: event.shiftKey && !withCommand(event),
      });
    },
    true,
  );
  pane.addEventListener(
    'keydown',
    (event) => {
      if (!isSelectKey(event)) return;
      const target = event.target as HTMLElement;
      const id = rowOf(target);
      const onTask =
        target.dataset.focusKey?.endsWith(':open') === true ||
        target.dataset.letters === 'off';
      if (id === undefined || !onTask) return;
      event.preventDefault();
      event.stopPropagation();
      pickAt(id, { toggle: true, range: false });
    },
    true,
  );

  /** A key meant for the selection: in the task list, not in a text field. */
  function forSelection(event: KeyboardEvent): boolean {
    const target = event.target;
    if (
      !pane.isConnected ||
      options.root.hidden ||
      pane.hidden ||
      event.defaultPrevented
    )
      return false;
    if (target === document.body) return true;
    return (
      target instanceof HTMLElement &&
      pane.contains(target) &&
      !isTextField(target) &&
      !target.isContentEditable
    );
  }
  document.addEventListener('keydown', (event) => {
    if (!forSelection(event) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (withCommand(event) && key === 'a') {
      if (selectEvery(options)) event.preventDefault();
    } else if (event.key === 'Escape' && options.selected().ids.size > 0) {
      event.preventDefault();
      options.select(NOTHING);
      options.announce('Selection cleared.');
    } else if (withCommand(event) && !event.shiftKey && key === 'z') {
      if (options.undo()) event.preventDefault();
    }
  });
}
