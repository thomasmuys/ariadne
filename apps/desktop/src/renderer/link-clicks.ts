import { commandKey } from './shell.ts';

/**
 * Opens web links clicked in an editor (a page or a task's description) with
 * `openWeb`. Links open on Ctrl+click (Cmd on macOS). A link card also opens
 * on a click once it is selected, so the first click only selects it (to
 * move or delete it), and a plain click in text still places the cursor.
 */
export function openLinksOnClick(
  element: HTMLElement,
  openWeb: (url: string) => void,
): void {
  let cardWasSelected = false;
  element.addEventListener('mousedown', (event) => {
    const card = (event.target as Element).closest('.link-card');
    cardWasSelected = !!card?.classList.contains('ProseMirror-selectednode');
  });
  element.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>(
      'a[href]',
    );
    if (!link) return;
    event.preventDefault();
    const mod = commandKey(event);
    let isWeb = false;
    try {
      isWeb = /^https?:$/.test(new URL(link.href).protocol);
    } catch {
      // Not an address at all: nothing to open.
    }
    if (isWeb && (mod || (link.matches('.link-card') && cardWasSelected))) {
      openWeb(link.href);
    }
  });
}
