import { currentSprint, openSprints, type Sprint } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import type { TasksContext } from '../tasks/tasks-context.ts';
import { deleteButton } from '../armed-button.ts';
import { sprintRow } from './sprint-rows.ts';

export interface SprintLists {
  /** The open sprints (or a line saying there are none), then the closed. */
  readonly elements: HTMLElement[];
  /**
   * Draws the sprints. Unless `force`, waits while the focus is in a list,
   * so a button is never replaced under the user.
   */
  render(force?: boolean): void;
}

/** What a sprint's row actions do. */
export interface SprintActions {
  edit(sprint: Sprint): void;
  close(sprint: Sprint): void;
  remove(sprint: Sprint): void;
}

/**
 * The open sprints, each with its days, progress and actions (edit, close,
 * delete), and the closed ones folded away below them.
 */
export function createSprintLists(
  context: TasksContext,
  labelledBy: string,
  actions: SprintActions,
): SprintLists {
  const openList = el('ul', { className: 'sprint-list' });
  openList.setAttribute('aria-labelledby', labelledBy);
  const empty = el('p', {
    className: 'sprint-empty',
    textContent: 'No sprints planned. Add the first one below.',
  });
  const closedList = el('ul', { className: 'sprint-list' });
  const closedCount = el('summary');
  const closed = el(
    'details',
    { className: 'sprints-closed' },
    closedCount,
    closedList,
  );

  function render(force = false): void {
    const active = document.activeElement;
    if (!force && (openList.contains(active) || closedList.contains(active)))
      return;
    const today = context.today();
    const current = currentSprint(context.sprints);
    const rowOf = (sprint: Sprint, buttons: HTMLElement[]) =>
      sprintRow(sprint, {
        tasks: context.tasks,
        today,
        current: sprint === current,
        actions: buttons,
      });
    const running = openSprints(context.sprints);
    openList.replaceChildren(
      ...running.map((sprint) =>
        rowOf(sprint, [
          rowButton('Edit', `Edit ${sprint.name}`, () => actions.edit(sprint)),
          rowButton('Close sprint…', `Close sprint… ${sprint.name}`, () =>
            actions.close(sprint),
          ),
          deleteButton(sprint.name, () => actions.remove(sprint)),
        ]),
      ),
    );
    empty.hidden = running.length > 0;
    const ended = context.sprints
      .filter((sprint) => sprint.closedAt !== null)
      .reverse();
    closed.hidden = ended.length === 0;
    closedCount.textContent = `Closed sprints (${ended.length})`;
    closedList.replaceChildren(
      ...ended.map((sprint) =>
        rowOf(sprint, [
          deleteButton(sprint.name, () => actions.remove(sprint)),
        ]),
      ),
    );
  }

  return { elements: [empty, openList, closed], render };
}

/** A quiet row action whose name says which sprint it acts on. */
function rowButton(
  text: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const element = button(text, onClick, { className: 'quiet small' });
  element.setAttribute('aria-label', label);
  return element;
}
