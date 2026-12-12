/**
 * Line icons, all from one set (Lucide, `icon-paths.ts`). An icon goes beside
 * its words in navigation, properties and toolbars; only well-known glyphs
 * stand alone (docs/design.md, Icons), and every such button still carries
 * its words as `aria-label` and tooltip, which `iconButton` and `setIcon` set
 * together.
 */
import { el } from './dom.ts';
import { ICON_PATHS } from './icon-paths.ts';

export type IconName = keyof typeof ICON_PATHS;

const SVG = 'http://www.w3.org/2000/svg';

/**
 * A decorative icon: hidden from screen readers, coloured like its text.
 * `filled` fills its shapes too (a star that is on).
 */
export function icon(name: IconName, style?: 'filled'): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', style ? `icon-glyph ${style}` : 'icon-glyph');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.dataset.icon = name;
  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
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
