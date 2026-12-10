import type { SubtasksOnDone } from '@ariadne/contracts';

export interface SubtasksConfirm {
  readonly element: HTMLElement;
  /** True while the question is on screen. */
  readonly open: boolean;
  /**
   * Asks what to do with the open tasks inside `key` now that it is done.
   * Resolves with the choice, or undefined if the move is cancelled. Asking
   * again cancels the question on screen.
   */
  ask(
    key: string,
    title: string,
    open: number,
    /** What the open ones are called: tasks in an epic, else subtasks. */
    noun?: 'subtask' | 'task',
  ): Promise<SubtasksOnDone | undefined>;
  /** Cancels the question on screen, if any. */
  cancel(): void;
}

/**
 * A small modal question shown when a task with open subtasks moves to
 * Done: finish them too, leave them open, or cancel the move.
 */
export function createSubtasksConfirm(): SubtasksConfirm {
  const element = document.createElement('div');
  element.className = 'subtasks-confirm dialog-backdrop';
  element.hidden = true;
  const box = document.createElement('div');
  box.className = 'dialog';
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-modal', 'true');
  const heading = document.createElement('h2');
  heading.id = 'subtasks-confirm-title';
  heading.className = 'dialog-title';
  box.setAttribute('aria-labelledby', heading.id);
  const message = document.createElement('p');
  message.id = 'subtasks-confirm-message';
  box.setAttribute('aria-describedby', message.id);
  const buttons = document.createElement('div');
  buttons.className = 'dialog-actions';
  const finish = document.createElement('button');
  finish.type = 'button';
  finish.className = 'primary';
  const leave = document.createElement('button');
  leave.type = 'button';
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.textContent = 'Cancel';
  // The primary action goes last (docs/design.md, Dialog).
  const order = [cancelButton, leave, finish];
  buttons.append(...order);
  box.append(heading, message, buttons);
  element.append(box);

  let settle: ((choice: SubtasksOnDone | undefined) => void) | undefined;

  /** The rest of the window, out of reach while the question is open. */
  const background = () =>
    [...(element.parentElement?.children ?? [])].filter(
      (child): child is HTMLElement =>
        child !== element && child instanceof HTMLElement,
    );

  function close(choice: SubtasksOnDone | undefined): void {
    const done = settle;
    settle = undefined;
    element.hidden = true;
    for (const child of background()) child.inert = false;
    done?.(choice);
  }

  finish.addEventListener('click', () => close('done'));
  leave.addEventListener('click', () => close('open'));
  cancelButton.addEventListener('click', () => close(undefined));
  // A click beside the question cancels it.
  element.addEventListener('click', (event) => {
    if (event.target === element) close(undefined);
  });
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(undefined);
      return;
    }
    // Keep Tab within the three buttons.
    if (event.key === 'Tab') {
      const at = order.indexOf(document.activeElement as HTMLButtonElement);
      const next = order.at((at + (event.shiftKey ? -1 : 1)) % order.length);
      event.preventDefault();
      next?.focus();
    }
  });

  return {
    element,
    get open() {
      return settle !== undefined;
    },
    ask(key, title, open, noun = 'subtask') {
      close(undefined);
      const what = `${open} open ${noun}${open === 1 ? '' : 's'}`;
      heading.textContent =
        open === 1
          ? `Finish the open ${noun} too?`
          : `Finish the open ${noun}s too?`;
      message.textContent = `${key} ${title || 'Untitled'} has ${what}. What should happen to ${open === 1 ? 'it' : 'them'}?`;
      finish.textContent = open === 1 ? 'Finish it too' : 'Finish them too';
      leave.textContent = open === 1 ? 'Leave it open' : 'Leave them open';
      element.hidden = false;
      for (const child of background()) child.inert = true;
      finish.focus();
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
    cancel: () => close(undefined),
  };
}
