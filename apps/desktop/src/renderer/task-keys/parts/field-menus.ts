import type { BulkTaskChange, Task } from '@ariadne/contracts';
import { findTask, type TasksContext } from '../../tasks/tasks-context.ts';
import { changeOf } from '../../task-selection/task-selection.ts';
import { didAction } from '../../tips/actions.ts';
import type { KeyField } from '../task-key-commands.ts';
import { fieldTitle, keyChoices, matchingChoices } from './key-choices.ts';
import { createKeyMenu, type KeyMenu } from './key-menu.ts';

export interface FieldMenusOptions {
  context: TasksContext;
  /** Where the menu shows when the task's key is not drawn. */
  pane: HTMLElement;
  /** Makes `change` to tasks `ids` in one host call, which Ctrl+Z undoes. */
  change(change: BulkTaskChange, ids: readonly string[]): void;
}

export interface FieldMenus {
  readonly menu: KeyMenu;
  /**
   * Opens the menu of `field` for the selected tasks, else task `focused`.
   * Says whether there was a task for it.
   */
  open(field: KeyField, focused: string | undefined): boolean;
}

/**
 * The menus S, P, D, L and M open: the field's choices for the tasks, and
 * the change the one picked makes, through the selection's bulk change so
 * one undo takes it back. Closing puts the focus back where it was.
 */
export function createFieldMenus({
  context,
  pane,
  change,
}: FieldMenusOptions): FieldMenus {
  const menu = createKeyMenu();

  /** The tasks a change goes to: those selected, else the one with focus. */
  function targets(focused: string | undefined): Task[] {
    const ids = context.selected.size > 0 ? [...context.selected] : [focused];
    return ids.flatMap((id) => findTask(context.tasks, id) ?? []);
  }

  /**
   * D opens the app's date picker (`date-picker/`), which reads typed days:
   * the bulk bar's for the selected tasks, else the task's own due field.
   * The focus goes back to the task once it closes, so J and K go on.
   */
  function openDatePicker(id: string, back: () => void): boolean {
    const key = CSS.escape(`${id}:due`);
    const picker =
      context.selected.size > 0
        ? pane.querySelector<HTMLElement>('.task-bulk-bar .date-picker')
        : context.root.querySelector<HTMLElement>(`[data-focus-key="${key}"]`);
    if (!picker) {
      context.announce(
        'Open the task, or show its Due column, to set a due date.',
      );
      return true;
    }
    picker.focus();
    picker.click();
    // Back on the task, unless the focus went somewhere else meanwhile.
    picker.addEventListener(
      'close',
      () =>
        setTimeout(() => {
          const at = document.activeElement;
          if (at === picker || at === document.body) back();
        }),
      { once: true },
    );
    return true;
  }

  function open(field: KeyField, focused: string | undefined): boolean {
    const tasks = targets(focused);
    const [first] = tasks;
    if (!first) return false;
    if (field === 'label' && context.labels.length === 0) {
      context.announce('There are no labels yet: add one from a task first.');
      return true;
    }
    const from = (document.activeElement as HTMLElement | null)?.dataset
      .focusKey;
    const back = () => {
      if (!from || !context.focusKey(from))
        context.focusKey(`${first.id}:open`);
    };
    didAction('task-key-used');
    if (field === 'due') return openDatePicker(first.id, back);
    const ids = tasks.map((task) => task.id);
    const choices = keyChoices(field, {
      tasks,
      labels: context.labels,
      projects: context.projects(),
    });
    const key = CSS.escape(`${first.id}:open`);
    const anchor =
      context.root.querySelector(`[data-focus-key="${key}"]`) ?? pane;
    menu.show(
      {
        title: fieldTitle(
          field,
          tasks.length === 1 ? first.key : `${tasks.length} tasks`,
        ),
        choices: (typed) => matchingChoices(choices, typed),
        pick: (choice) => {
          back();
          const picked = changeOf(choice.value, context.today());
          if (picked) change(picked, ids);
        },
        // Focus that went somewhere real (the palette, a click) stays there.
        cancel: (restore) => {
          if (restore) back();
          else
            setTimeout(() => {
              if (document.activeElement === document.body) back();
            });
        },
      },
      anchor,
    );
    return true;
  }

  return { menu, open };
}
