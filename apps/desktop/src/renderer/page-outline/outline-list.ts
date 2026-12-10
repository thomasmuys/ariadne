import type { OutlineHeading } from '@ariadne/editor';
import { el } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';

export interface OutlineList {
  /** The list and its empty state, to put in the outline. */
  readonly elements: readonly HTMLElement[];
  /** Redraws the list in place, so a focused row keeps its focus. */
  render(headings: readonly OutlineHeading[]): void;
  /** Marks the heading at `index` as the section on screen; -1 marks none. */
  mark(index: number): void;
  /** Focuses the marked heading, or the first. */
  focusCurrent(): void;
}

/** The row's key: Up, Down, Home and End move between headings. */
function step(key: string, at: number, last: number): number | undefined {
  if (key === 'ArrowDown') return Math.min(at + 1, last);
  if (key === 'ArrowUp') return Math.max(at - 1, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  return undefined;
}

/**
 * The outline's list of headings, as buttons indented by level, with an
 * empty state for a page that has none. `pick` gets the heading's index.
 */
export function createOutlineList(pick: (index: number) => void): OutlineList {
  const list = el('ol', { className: 'page-outline-list' });
  const empty = createEmptyState({
    text: 'Headings you add show here.',
    compact: true,
    hidden: true,
  });

  const items = () => [
    ...list.querySelectorAll<HTMLButtonElement>('.page-outline-item'),
  ];

  list.addEventListener('click', (event) => {
    const item = (event.target as Element).closest<HTMLButtonElement>(
      '.page-outline-item',
    );
    if (item) pick(Number(item.dataset.index));
  });

  list.addEventListener('keydown', (event) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 ? undefined : step(event.key, at, all.length - 1);
    if (next === undefined) return;
    event.preventDefault();
    all[next]?.focus();
  });

  return {
    elements: [list, empty.element],
    render(headings) {
      const rows = [...list.children];
      for (const [index, heading] of headings.entries()) {
        let row = rows[index];
        if (!row) {
          row = el('li', {}, el('button', { type: 'button' }));
          list.append(row);
        }
        const item = row.firstElementChild as HTMLButtonElement;
        item.className = `page-outline-item level-${heading.level}`;
        item.classList.toggle('untitled', !heading.text);
        const text = heading.text || 'Untitled heading';
        if (item.textContent !== text) item.textContent = text;
        item.dataset.index = String(index);
      }
      for (const row of rows.slice(headings.length)) row.remove();
      empty.show(headings.length === 0);
    },
    mark(index) {
      for (const [at, item] of items().entries()) {
        if (at === index) item.setAttribute('aria-current', 'location');
        else item.removeAttribute('aria-current');
      }
    },
    focusCurrent() {
      const target =
        list.querySelector<HTMLButtonElement>('[aria-current]') ?? items()[0];
      target?.focus();
    },
  };
}
