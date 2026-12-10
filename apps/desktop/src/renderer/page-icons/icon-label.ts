import { el } from '../dom.ts';

/** Something shown by title with an optional icon: a page or a project. */
interface Iconed {
  title: string;
  icon: string;
}

/** The title with its icon before it, for lists that show plain text. */
export function iconTitle({ title, icon }: Iconed): string {
  const text = title || 'Untitled';
  return icon ? `${icon} ${text}` : text;
}

/**
 * The icon as a mark before a title. Screen readers skip it: the title
 * already names the page, and an emoji's name ("video game") is noise.
 */
export function iconMark(icon: string): HTMLSpanElement {
  const mark = el('span', { className: 'page-icon', textContent: icon });
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

/** Puts the icon's mark first in `element`, if there is an icon. */
export function prependIcon(element: HTMLElement, icon: string): void {
  if (icon) element.prepend(iconMark(icon));
}
