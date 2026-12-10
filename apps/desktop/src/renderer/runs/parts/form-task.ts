import { el } from '../../dom.ts';

/** The task a run is for. */
export interface TaskLink {
  id: string;
  key: string;
  title: string;
  projectId: string;
}

export interface FormTask {
  readonly element: HTMLElement;
  /** The task a run started from the form will link to. */
  readonly value: TaskLink | undefined;
  set(task: TaskLink | undefined): void;
  /** Runs after the user chose not to link the task. */
  onRemove(listener: () => void): void;
}

/** The new run form's line naming the task it is for, with Don’t link. */
export function createFormTask(): FormTask {
  let value: TaskLink | undefined;
  const text = el('span');
  const remove = el('button', {
    type: 'button',
    className: 'new-run-task-remove',
    textContent: 'Don’t link',
  });
  const element = el('p', { className: 'new-run-task' }, text, ' ', remove);
  element.hidden = true;

  function set(task: TaskLink | undefined): void {
    value = task;
    element.hidden = !task;
    text.textContent = task
      ? `For task ${task.key}: ${task.title || 'Untitled'}`
      : '';
    remove.setAttribute(
      'aria-label',
      task ? `Don’t link this run to ${task.key}` : 'Don’t link to a task',
    );
  }

  return {
    element,
    get value() {
      return value;
    },
    set,
    onRemove(listener) {
      remove.addEventListener('click', () => {
        set(undefined);
        listener();
      });
    },
  };
}
