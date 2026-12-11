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

/** Fills `row` with its icon, its words and its key, when it has one. */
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
};

/**
 * Draws the rows written in the window's HTML: each holds its words, then
 * its key in a `kbd` when it has one.
 */
export function drawNavRows(root: ParentNode): void {
  for (const [id, name] of Object.entries(HTML_ROWS)) {
    const row = root.querySelector<HTMLElement>(`#${id}`);
    if (!row || row.querySelector('.icon-glyph')) continue;
    const kbd = row.querySelector('kbd');
    const words = kbd ? row.querySelector('span') : row;
    fillNavRow(row, name, words?.textContent.trim() ?? '', kbd?.textContent);
  }
}
