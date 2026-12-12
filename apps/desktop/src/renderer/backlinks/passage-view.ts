import type { Passage, PassageGroup } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { prependIcon } from '../page-icons/icon-label.ts';
import type { Shell } from '../shell.ts';

/** A page's title as lists show it: a title still being typed, or the stored one. */
export type TitleOf = (pageId: string, stored: string) => string;

/** Titles as the window knows them now, over those a passage stored. */
export function currentTitles(
  shell: Pick<Shell, 'pendingRenames' | 'pagesById'>,
): TitleOf {
  return (pageId, stored) =>
    shell.pendingRenames.get(pageId) ??
    shell.pagesById.get(pageId)?.title ??
    stored;
}

/**
 * A passage's words: plain text, chips by their page's current title, and
 * the link or mention it is about marked.
 */
function passageNodes(passage: Passage, titleOf: TitleOf): Node[] {
  const nodes: Node[] = [];
  if (passage.cutBefore) nodes.push(document.createTextNode('…'));
  for (const part of passage.parts) {
    let node: Node;
    if (part.pageId) {
      node = el('span', {
        className: 'backlink-chip',
        textContent: titleOf(part.pageId, part.text) || 'Untitled',
      });
    } else {
      node = document.createTextNode(part.text);
    }
    nodes.push(part.match ? el('mark', {}, node) : node);
  }
  if (passage.cutAfter) nodes.push(document.createTextNode('…'));
  return nodes;
}

/** A passage's words as one line of text, for a button's name. */
function passageText(passage: Passage, titleOf: TitleOf): string {
  return passage.parts
    .map((part) =>
      part.pageId ? titleOf(part.pageId, part.text) || 'Untitled' : part.text,
    )
    .join('');
}

/** What one page's entry in a list needs. */
export interface GroupActions {
  /** Opens the page at its top. */
  open(): void;
  /** Opens the page at the passage's spot. */
  openAt(passage: Passage): void;
  /** Turns the passage's mention into a link; left out in Linked from. */
  link?(passage: Passage): void;
}

/**
 * Marks every Link in `list` busy while one is on its way: the mentions'
 * numbers change with it. `aria-disabled` rather than `disabled`, so the
 * pressed one keeps the focus.
 */
function markLinking(list: HTMLElement, pressed: HTMLButtonElement): void {
  for (const button of list.querySelectorAll('.backlink-link')) {
    button.setAttribute('aria-disabled', 'true');
  }
  pressed.textContent = 'Linking…';
  pressed.setAttribute(
    'aria-label',
    (pressed.getAttribute('aria-label') ?? '').replace(/^Link /, 'Linking '),
  );
}

/**
 * One page in Linked from or Unlinked mentions: its title, which opens it,
 * then each passage, which opens it at that spot, with Link beside each
 * mention. `data-focus-key` lets a redraw put the focus back.
 */
export function groupItem(
  group: PassageGroup,
  titleOf: TitleOf,
  actions: GroupActions,
): HTMLLIElement {
  const title = titleOf(group.id, group.title) || 'Untitled';
  const head = el('button', {
    type: 'button',
    className: 'backlink-title',
    textContent: title,
  });
  head.dataset.focusKey = `${group.id}:open`;
  prependIcon(head, group.icon);
  head.addEventListener('click', actions.open);
  const passages = el('ul', { className: 'backlink-passages' });
  for (const passage of group.passages) {
    const open = el(
      'button',
      { type: 'button', className: 'backlink-passage' },
      ...passageNodes(passage, titleOf),
    );
    open.dataset.focusKey = `${group.id}:${passage.at}`;
    open.setAttribute(
      'aria-label',
      `Open ${title} at “${passageText(passage, titleOf)}”`,
    );
    open.addEventListener('click', () => actions.openAt(passage));
    const item = el('li', {}, open);
    const { link } = actions;
    if (link) {
      const button = el('button', {
        type: 'button',
        className: 'small backlink-link',
        textContent: 'Link',
        title: 'Turn this mention into a link',
      });
      button.dataset.focusKey = `${group.id}:${passage.at}:link`;
      button.setAttribute('aria-label', `Link the mention in ${title}`);
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-disabled') === 'true') return;
        markLinking(passages.closest('.backlink-pages') ?? passages, button);
        link(passage);
      });
      item.append(button);
    }
    passages.append(item);
  }
  return el('li', { className: 'backlink-page' }, head, passages);
}

/**
 * Redraws `container` with `draw`, keeping the keyboard where it was: on
 * the element with the same focus key, or failing that (a mention just
 * linked is gone) on the one now in its place, or on `fallback`.
 */
export function keepingFocus(
  container: HTMLElement,
  draw: () => void,
  fallback: () => HTMLElement | undefined,
): void {
  const active = document.activeElement;
  const had = active instanceof HTMLElement && container.contains(active);
  const keyed = () => [
    ...container.querySelectorAll<HTMLElement>('[data-focus-key]'),
  ];
  const key = had ? active.dataset.focusKey : undefined;
  const index = had ? keyed().indexOf(active) : -1;
  draw();
  if (!had || container.contains(document.activeElement)) return;
  const now = keyed().filter((element) => !element.hidden);
  const same = key
    ? now.find((element) => element.dataset.focusKey === key)
    : undefined;
  const target =
    same ??
    (index >= 0 ? now[Math.min(index, now.length - 1)] : undefined) ??
    fallback();
  target?.focus();
}
