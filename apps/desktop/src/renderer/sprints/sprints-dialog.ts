import type { Sprint } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import type { TasksContext } from '../tasks/tasks-context.ts';
import { createCloseStep } from './close-step.ts';
import { createSprintForm } from './sprint-form.ts';
import { createSprintLists } from './sprint-lists.ts';

export interface SprintsDialog {
  /** The view header's button that opens the dialog. */
  readonly opener: HTMLButtonElement;
  readonly element: HTMLElement;
  /** Draws the sprints again after the tasks or sprints changed. */
  render(): void;
  /** Closes the dialog, if open. */
  close(): void;
}

/**
 * Planning sprints: the open ones with their days and progress, a form to
 * add or change one, closing one (see `close-step.ts`) and the closed ones.
 * A modal dialog over the task view.
 */
export function createSprintsDialog(context: TasksContext): SprintsDialog {
  const opener = button('Sprints', () => open(), { className: 'quiet small' });
  opener.setAttribute('aria-haspopup', 'dialog');
  const title = el('h2', {
    className: 'dialog-title',
    id: 'sprints-title',
    textContent: 'Sprints',
    tabIndex: -1,
  });
  const status = el('p', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  /** Says what happened, and draws the change this dialog made. */
  const tell = (text: string) => {
    status.textContent = text;
    changed();
  };
  const form = createSprintForm(context, (sprint, created) =>
    tell(created ? `${sprint.name} added.` : `${sprint.name} saved.`),
  );
  const lists = createSprintLists(context, title.id, {
    edit: (sprint) => form.edit(sprint),
    close: (sprint) => {
      main.hidden = true;
      step.element.hidden = false;
      step.show(sprint);
    },
    remove,
  });
  const main = el(
    'section',
    { className: 'sprints-main' },
    title,
    ...lists.elements,
    form.element,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Done', () => close()),
    ),
  );
  const step = createCloseStep(context, {
    onDone: (text) => {
      backToList();
      tell(text);
    },
    onCancel: backToList,
  });
  const element = modalDialog(title.id, main, step.element, status);
  element.classList.add('sprints-backdrop');
  element.firstElementChild?.classList.add('sprints-dialog');
  element.hidden = step.element.hidden = true;

  function open(): void {
    form.reset();
    main.hidden = false;
    step.element.hidden = true;
    element.hidden = false;
    setOthersInert(element, true);
    lists.render(true);
    title.focus();
  }

  function close(): void {
    step.cancel();
    if (element.hidden) return;
    element.hidden = true;
    setOthersInert(element, false);
    opener.focus();
  }

  function backToList(): void {
    step.cancel();
    main.hidden = false;
    step.element.hidden = true;
    title.focus();
  }

  /**
   * A change this dialog made: the host tells only the other windows, and a
   * list fetched before it landed may be stale.
   */
  function changed(): void {
    context.changes.drop();
    lists.render(true);
    context.run(context.refresh());
  }

  function remove(sprint: Sprint): void {
    context.api.call('sprints.delete', { id: sprint.id }).then(
      () => {
        context.sprints = context.sprints.filter((s) => s.id !== sprint.id);
        if (form.editing === sprint.id) form.reset();
        tell(`${sprint.name} deleted; its tasks are back in the backlog.`);
        title.focus();
      },
      (error: unknown) => {
        status.textContent = `Could not delete ${sprint.name}.`;
        context.onError(error);
      },
    );
  }

  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (step.element.hidden) close();
    else backToList();
  });

  return {
    opener,
    element,
    render: () => {
      if (!element.hidden) lists.render();
    },
    close,
  };
}
