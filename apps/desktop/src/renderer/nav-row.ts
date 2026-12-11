/**
 * The sidebar's navigation rows (docs/design.md, Sidebar): an icon, the
 * row's words, and its key, which shows on hover and in the tooltip.
 */
import { el } from './dom.ts';
import { icon, type IconName } from './icons.ts';

/** The tooltip of a row: what it opens, then its key in brackets. */
export function navRowTitle(title: string, shortcut?: string): string {
  return shortcut ? `${title} (${shortcut})` : title;
}

/** Fills a new `row` with its icon, its words and its key, when it has one. */
export function fillNavRow(
  row: HTMLElement,
  name: IconName,
  label: string,
  shortcut?: string,
): void {
  row.replaceChildren(
    icon(name),
    el('span', { className: 'nav-label', textContent: label }),
    ...(shortcut ? [el('kbd', { textContent: shortcut })] : []),
  );
}

/**
 * The icons of the rows written in the window's HTML, by row id. The rows a
 * view adds name theirs in their `MainViewSpec`.
 */
const HTML_ROWS: Readonly<Record<string, IconName>> = {
  'open-search': 'search',
  'open-today': 'today',
  'open-tasks': 'tasks',
  'open-project-home': 'home',
};

/**
 * Draws the rows written in the window's HTML: puts the icon before each
 * row's words, which go in a `.nav-label`. What else a row holds (its key, a
 * count another module added) stays where it is.
 */
export function drawNavRows(root: ParentNode): void {
  for (const [id, name] of Object.entries(HTML_ROWS)) {
    const row = root.querySelector<HTMLElement>(`#${id}`);
    if (!row || row.querySelector('.icon-glyph')) continue;
    const words = row.querySelector('span:not(.nav-badge)');
    if (words) words.classList.add('nav-label');
    else {
      // Words written straight in the row: move them into a label.
      const texts = [...row.childNodes].filter((node) => node.nodeType === 3);
      const text = texts.map((node) => node.textContent).join('');
      for (const node of texts) node.remove();
      row.prepend(
        el('span', { className: 'nav-label', textContent: text.trim() }),
      );
    }
    row.prepend(icon(name));
  }
}
