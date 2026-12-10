import { el } from './dom.ts';

/**
 * Puts everything in the window but `dialog` out of reach while it is open
 * (`inert`), or gives it back: the dialog's siblings, and theirs at every
 * level up to the body, so the sidebar is out of reach too.
 */
export function setOthersInert(dialog: HTMLElement, inert: boolean): void {
  for (
    let node: HTMLElement | null = dialog;
    node && node !== document.body;
    node = node.parentElement
  ) {
    for (const sibling of node.parentElement?.children ?? []) {
      if (sibling !== node && sibling instanceof HTMLElement) {
        sibling.inert = inert;
      }
    }
  }
}

/** Whether a modal dialog other than `own` is open. */
export function dialogOpen(own?: HTMLElement): boolean {
  return [
    ...document.querySelectorAll<HTMLElement>('.dialog-backdrop:not([hidden])'),
  ].some((backdrop) => backdrop !== own);
}

/** Menus, popovers and dialogs, open or not. */
const OVERLAYS = '[role="dialog"], .menu, [aria-modal="true"]';

/** Whether a menu, popover or dialog shows anywhere in the window. */
export function overlayOpen(): boolean {
  for (const element of document.querySelectorAll<HTMLElement>(OVERLAYS)) {
    if (element.closest('[hidden]')) continue;
    if (element.checkVisibility()) return true;
  }
  return false;
}

/**
 * A modal dialog (`.dialog`, named by the heading `labelledBy`) holding
 * `children`, on its backdrop. Returns the backdrop, hidden.
 */
export function modalDialog(
  labelledBy: string,
  ...children: HTMLElement[]
): HTMLElement {
  const box = el('div', { className: 'dialog' }, ...children);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', labelledBy);
  const backdrop = el('div', { className: 'dialog-backdrop' }, box);
  backdrop.hidden = true;
  return backdrop;
}
