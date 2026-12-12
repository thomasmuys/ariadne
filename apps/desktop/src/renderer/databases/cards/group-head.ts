import { el } from '../../dom.ts';
import { icon, iconButton } from '../../icons.ts';
import { choicePill } from '../property-display.ts';
import { rowCount } from '../rows.ts';
import type { CardGroup } from './card-groups.ts';

/*
 * The head of a board's column, a board's lane or a list's section (#909):
 * a button that folds it, with the group's name as its pill and how many
 * rows it holds, and + to add a row to it. The head drags to reorder the
 * groups, and Alt with an arrow key moves it from the keyboard.
 */

export interface GroupHeadHooks {
  fold(group: CardGroup): void;
  keydown(group: CardGroup, event: KeyboardEvent): void;
  /** Adds a row to the group; left out where a row can't be put there. */
  add?: ((group: CardGroup) => void) | undefined;
  /** Starts dragging the head; left out where groups can't be reordered. */
  dragStart?:
    | ((group: CardGroup, head: HTMLElement, event: DragEvent) => void)
    | undefined;
}

/** The group's name as its column shows it: an option's pill, or words. */
function nameOf(group: CardGroup): HTMLElement {
  return group.choice
    ? choicePill(group.name, group.color, group.status)
    : el('span', { className: 'db-group-name', textContent: group.name });
}

/**
 * What a head draws from `group`, with the cards' look `version`: a
 * redraw that changes none of it keeps the head, and its focus.
 */
export const headStamp = (group: CardGroup, version: number): string =>
  JSON.stringify([
    version,
    group.name,
    group.color,
    group.status,
    group.rows.length,
    group.folded,
  ]);

export function groupHead(
  group: CardGroup,
  focusKey: string,
  hooks: GroupHeadHooks,
): HTMLElement {
  const count = group.rows.length;
  const fold = el(
    'button',
    { type: 'button', className: 'db-group-fold quiet' },
    icon(group.folded ? 'chevronRight' : 'chevronDown'),
    nameOf(group),
    el('span', { className: 'db-group-count', textContent: String(count) }),
  );
  fold.dataset.focusKey = focusKey;
  fold.setAttribute('aria-expanded', String(!group.folded));
  fold.setAttribute('aria-label', `${group.name}, ${rowCount(count)}`);
  fold.title = group.folded ? 'Unfold the group' : 'Fold the group';
  fold.addEventListener('click', () => hooks.fold(group));
  fold.addEventListener('keydown', (event) => hooks.keydown(group, event));
  const head = el('div', { className: 'db-group-head' }, fold);
  const { add, dragStart } = hooks;
  if (add) {
    const plus = iconButton('plus', `New row in ${group.name}`);
    plus.classList.add('quiet', 'db-group-add');
    plus.addEventListener('click', () => add(group));
    head.append(plus);
  }
  if (dragStart) {
    head.draggable = true;
    head.addEventListener('dragstart', (event) => {
      // Only the head itself: a card dragged inside the column is a card.
      if (event.target === head || event.target === fold) {
        dragStart(group, head, event);
      }
    });
  }
  return head;
}
