import type { Sprint, Task } from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { el } from '../dom.ts';
import { sprintDays, sprintProgress, sprintTiming } from './sprint-text.ts';

/** A Delete button that acts on its second press (`armOnce`). */
export function deleteButton(
  name: string,
  onConfirm: () => void,
): HTMLButtonElement {
  const element = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Delete',
  });
  element.setAttribute('aria-label', `Delete ${name}`);
  armOnce(element, {
    armedText: 'Confirm delete',
    armedLabel: `Confirm delete ${name}`,
    onConfirm,
  });
  return element;
}

/**
 * One sprint in the list: its name (and "Current" for the running one), its
 * days, where it stands and how many of its tasks are done, then `actions`.
 */
export function sprintRow(
  sprint: Sprint,
  {
    tasks,
    today,
    current,
    actions,
  }: {
    tasks: readonly Task[];
    today: string;
    current: boolean;
    actions: HTMLElement[];
  },
): HTMLLIElement {
  const { done, total } = sprintProgress(tasks, sprint);
  const name = el(
    'div',
    { className: 'sprint-name' },
    el('span', { textContent: sprint.name }),
  );
  if (current) {
    name.append(
      el('span', { className: 'sprint-current', textContent: 'Current' }),
    );
  }
  const facts = [
    sprintDays(sprint, today),
    ...(sprint.closedAt === null ? [sprintTiming(sprint, today)] : []),
    total === 0 ? 'No tasks' : `${done} of ${total} done`,
  ];
  const item = el(
    'li',
    { className: 'sprint-row' },
    el(
      'div',
      { className: 'sprint-summary' },
      name,
      el('div', { className: 'sprint-facts', textContent: facts.join(' · ') }),
    ),
    el('div', { className: 'sprint-actions' }, ...actions),
  );
  item.dataset.sprint = sprint.id;
  return item;
}
