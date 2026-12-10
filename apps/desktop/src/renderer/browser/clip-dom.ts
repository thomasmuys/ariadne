import { el } from '../dom.ts';
import { createPanelHead } from '../view-head.ts';
import type { ClipTarget } from './clip-targets.ts';

/** What the clip panel can do with the active tab. */
export type ClipWhat = 'selection' | 'article' | 'link';

/** The elements of the clip panel. */
export interface ClipDom {
  /** Finds a page, or names a new one. */
  find: HTMLInputElement;
  list: HTMLUListElement;
  actions: Record<ClipWhat, HTMLButtonElement>;
  statusText: HTMLElement;
  openButton: HTMLButtonElement;
}

/** Draws the clip panel into `panel`: header, page finder, actions, status. */
export function createClipDom(
  panel: HTMLElement,
  onClose: () => void,
): ClipDom {
  const find = el('input', {
    id: `${panel.id}-find`,
    type: 'search',
    placeholder: 'Find a page, or name a new one',
    autocomplete: 'off',
    spellcheck: false,
  });
  const list = el('ul', { id: `${panel.id}-pages`, className: 'clip-pages' });
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Pages');
  find.setAttribute('role', 'combobox');
  find.setAttribute('aria-autocomplete', 'list');
  find.setAttribute('aria-expanded', 'true');
  find.setAttribute('aria-controls', list.id);
  const label = el('label', {
    className: 'clip-label',
    htmlFor: find.id,
    textContent: 'Clip to',
  });
  const action = (textContent: string, className = '') =>
    el('button', { type: 'button', className, textContent });
  const actions = {
    selection: action('Clip selection', 'primary'),
    article: action('Clip article'),
    link: action('Save link'),
  };
  const statusText = el('span');
  const openButton = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Open page',
    hidden: true,
  });
  const status = el('p', { className: 'clip-status' }, statusText, openButton);
  status.setAttribute('role', 'status');
  const head = createPanelHead(panel, 'Clip', 'Close clipping', onClose);
  const buttons = el(
    'div',
    { className: 'clip-actions' },
    ...Object.values(actions),
  );
  const body = el(
    'div',
    { className: 'clip-body' },
    label,
    find,
    list,
    buttons,
    status,
  );
  panel.append(head.element, body);
  return { find, list, actions, statusText, openButton };
}

export const targetKey = (target: ClipTarget) =>
  target.kind === 'page' ? target.id : `new:${target.title}`;

/** The target `by` places after (or before) `chosen`, staying in the list. */
export function nextTarget(
  targets: readonly ClipTarget[],
  chosen: string | undefined,
  by: number,
): string | undefined {
  const at = targets.findIndex((target) => targetKey(target) === chosen);
  const next = targets[Math.max(0, Math.min(targets.length - 1, at + by))];
  return next ? targetKey(next) : chosen;
}

/**
 * Lists the pages a clip can go to, `chosen` marked as the field's active
 * option. A press on one calls `choose`; the field keeps focus.
 */
export function drawTargets(
  dom: Pick<ClipDom, 'find' | 'list'>,
  targets: readonly ClipTarget[],
  chosen: string | undefined,
  choose: (key: string) => void,
): void {
  const { find, list } = dom;
  find.removeAttribute('aria-activedescendant');
  list.replaceChildren(
    ...targets.map((target, index) => {
      const item = el('li', {
        id: `${list.id}-${index}`,
        className: 'clip-page',
        textContent:
          target.kind === 'new' ? `New page “${target.title}”` : target.title,
      });
      const selected = targetKey(target) === chosen;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(selected));
      if (selected) find.setAttribute('aria-activedescendant', item.id);
      item.addEventListener('mousedown', (event) => {
        event.preventDefault();
        choose(targetKey(target));
      });
      return item;
    }),
  );
  if (targets.length === 0) {
    const empty = el('li', {
      className: 'clip-empty',
      textContent: 'No pages yet. Type a name to make one.',
    });
    empty.setAttribute('role', 'presentation');
    list.append(empty);
  }
}
