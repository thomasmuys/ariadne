import { dialogOpen } from './modal.ts';
import { findKeyAction } from './page-find/find-keys.ts';
import { isMac } from './shell.ts';

/**
 * Ctrl+F (Cmd+F) runs `find` while `active` says the view shows, unless a
 * dialog is open over it.
 */
export function onFindKey(
  active: () => boolean,
  find: () => void,
  scope: HTMLElement | Document = document,
): void {
  scope.addEventListener('keydown', (event) => {
    if (!(event instanceof KeyboardEvent)) return;
    if (!active() || event.defaultPrevented || dialogOpen()) return;
    if (findKeyAction(event, isMac()) !== 'find') return;
    event.preventDefault();
    find();
  });
}
