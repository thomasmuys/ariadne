import { el } from '../../dom.ts';
import { icon, iconButton } from '../../icons.ts';
import { PRIORITY_ICONS } from '../../task-marks/mark-icons.ts';
import { statusIcon } from '../../task-marks/task-marks.ts';
import type { ListGroup } from '../task-groups.ts';

/** The head of one of the list's groups. */
export interface ListGroupHead {
  readonly element: HTMLElement;
  /** The heading, whose id names the group's list. */
  readonly title: HTMLElement;
  /** Shows `group`'s name, icon and `count`, folded or not. */
  draw(group: ListGroup, count: string, folded: boolean): void;
}

/**
 * A group's head (#820): a button with a chevron, the group's icon (a
 * status circle or priority bars), its name and count that folds the group,
 * and a + that starts a task in it. `id` must be unique in the window.
 */
export function createListGroupHead({
  id,
  listId,
  fold,
  add,
}: {
  id: string;
  listId: string;
  fold(): void;
  add(): void;
}): ListGroupHead {
  const title = el('h2', { className: 'task-group-title', id });
  const name = el('span', { className: 'task-group-name' });
  const count = el('span', { className: 'task-group-count' });
  const toggle = el('button', {
    type: 'button',
    className: 'task-group-fold',
  });
  toggle.setAttribute('aria-controls', listId);
  toggle.dataset.focusKey = `fold:${id}`;
  toggle.addEventListener('click', fold);
  title.append(toggle);
  const plus = iconButton('plus', 'Add a task');
  plus.classList.add('task-group-add');
  plus.dataset.focusKey = `add:${id}`;
  plus.addEventListener('click', add);
  const element = el('div', { className: 'task-group-head' }, title, plus);
  let shown = '';

  return {
    element,
    title,
    draw(group, text, folded) {
      toggle.setAttribute('aria-expanded', String(!folded));
      toggle.title = folded ? 'Show the group' : 'Fold the group';
      // The icon and name change only with the group, not on every redraw.
      const look = `${group.name}|${group.status ?? ''}|${group.priority ?? ''}`;
      if (look !== shown) {
        shown = look;
        name.textContent = group.name;
        const mark = group.status
          ? statusIcon(group.status)
          : group.priority
            ? icon(PRIORITY_ICONS[group.priority])
            : undefined;
        toggle.replaceChildren(
          icon('chevronRight'),
          ...(mark ? [mark] : []),
          name,
          ' ',
          count,
        );
        plus.setAttribute('aria-label', `Add a task to ${group.name}`);
        plus.title = `Add a task to ${group.name}`;
      }
      count.textContent = text;
      // A group no task can be added to (Overdue) offers no +.
      plus.hidden = !group.adds;
    },
  };
}
