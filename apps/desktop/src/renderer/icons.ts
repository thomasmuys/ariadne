/**
 * Line icons for buttons that show a glyph instead of words. The design
 * system allows only well-known glyphs to stand alone (docs/design.md,
 * Button); every such button still carries its words as `aria-label` and
 * tooltip, which `iconButton` and `setIcon` set together.
 */
import { el } from './dom.ts';

/** A cross: stop loading, or remove a chip. */
const CROSS = 'm4 4 8 8M12 4l-8 8';

/** The icons the app draws, as SVG path data in a 16 × 16 box. */
const PATHS = {
  back: 'M13 8H3M7 4 3 8l4 4',
  forward: 'M3 8h10M9 4l4 4-4 4',
  reload: 'M13 8a5 5 0 1 1-1.46-3.54M11.8 1.8v2.9H8.9',
  stop: CROSS,
  close: CROSS,
  plus: 'M8 3v10M3 8h10',
  check: 'm3.5 8.5 3 3 6-7',
  chevronDown: 'm4 6 4 4 4-4',
  chevronUp: 'm4 10 4-4 4 4',
  /** The assistant's previous and next answer to a question. */
  chevronLeft: 'm10 4-4 4 4 4',
  chevronRight: 'm6 4 4 4-4 4',
  /** A date picker's field (`date-picker/`). */
  calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3',
  /** Two arrows chasing each other: a task that repeats. */
  repeat:
    'M2.5 7.5v-1A2.5 2.5 0 0 1 5 4h8.5M11 1.5 13.5 4 11 6.5M13.5 8.5v1A2.5 2.5 0 0 1 11 12H2.5M5 14.5 2.5 12 5 9.5',
  /** The rail's global icons (docs/design.md, Project rail). */
  home: 'M2 7.5 8 2.5l6 5M3.75 6.25V13.5h3v-3.5h2.5v3.5h3V6.25',
  grid: 'M2.5 2.5h4.25v4.25H2.5zM9.25 2.5h4.25v4.25H9.25zM2.5 9.25h4.25v4.25H2.5zM9.25 9.25h4.25v4.25H9.25z',
  settings:
    'M8 5.75a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 1 0 0-4.5zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4',
  sidebar: 'M2.5 3h11v10h-11zM6.5 3v10',
  /** A heartbeat line: the app's status. */
  pulse: 'M1.5 8.5h3l1.75-4.5 3.5 8 1.75-3.5h3',
  /** The title bar's menu button and search box (#921). */
  menu: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9zM10.4 10.4l3.1 3.1',
  /** The selection toolbar's marks (docs/design.md, Button). */
  code: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5',
  link: 'M6.75 9.25a2.5 2.5 0 0 0 3.54 0l2.47-2.47a2.5 2.5 0 0 0-3.54-3.54l-.97.97M9.25 6.75a2.5 2.5 0 0 0-3.54 0L3.24 9.22a2.5 2.5 0 0 0 3.54 3.54l.97-.97',
  highlight: 'M10 2.5 13.5 6l-6 6H4V8.5zM2.5 14.5h11',
} as const;

export type IconName = keyof typeof PATHS;

const SVG = 'http://www.w3.org/2000/svg';

/** A decorative icon: hidden from screen readers, coloured like its text. */
export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'icon-glyph');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.dataset.icon = name;
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

/**
 * Shows `name` in `target` and names it `label`. The tooltip adds `keys`, the
 * shortcut, in brackets when there is one.
 */
export function setIcon(
  target: HTMLButtonElement,
  name: IconName,
  label: string,
  keys?: string,
): void {
  if (target.firstElementChild?.getAttribute('data-icon') !== name) {
    target.replaceChildren(icon(name));
  }
  target.setAttribute('aria-label', label);
  target.title = keys ? `${label} (${keys})` : label;
}

/** A quiet, square button that shows an icon and is named `label`. */
export function iconButton(
  name: IconName,
  label: string,
  keys?: string,
): HTMLButtonElement {
  const element = el('button', { type: 'button', className: 'icon square' });
  setIcon(element, name, label, keys);
  return element;
}
