import { MAX_FIND_MATCHES, type FindStatus } from '@ariadne/editor';

/**
 * What a key asks of find in a page: Ctrl+F (Cmd+F) opens the find bar,
 * Ctrl+H opens it with Replace. On a Mac Cmd+H hides the app, so Replace is
 * Cmd+Option+F there, as in other Mac editors.
 */
export function findKeyAction(
  event: KeyboardEvent,
  mac: boolean,
): 'find' | 'replace' | undefined {
  const mod = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  if (!mod || other || event.shiftKey) return undefined;
  if (event.altKey) {
    // Option changes the letter a Mac key types, so read the key's place.
    // AltGr is Ctrl+Alt on Windows: leave it to type with.
    return mac && event.code === 'KeyF' ? 'replace' : undefined;
  }
  // The letter typed, as other shortcuts read it, so Dvorak works too.
  const letter = `Key${event.key.toUpperCase()}`;
  if (letter === 'KeyF') return 'find';
  if (letter === 'KeyH' && !mac) return 'replace';
  return undefined;
}

/** The keys that open Replace, as ProseMirror names them. */
export function replaceKey(mac: boolean): string {
  return mac ? 'Mod-Alt-f' : 'Mod-h';
}

/** What the find bar says about the matches. */
export function findCountText({ query, matches, active }: FindStatus): string {
  if (!query) return '';
  if (matches === 0) return 'No matches';
  const more = matches >= MAX_FIND_MATCHES ? '+' : '';
  return `${active + 1} of ${matches}${more}`;
}
