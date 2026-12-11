import { commandKey, isMac } from './shell.ts';

/**
 * Ctrl+Alt+M (⌘⌥M on macOS): comment on the selected text in a page, or on
 * the open task. AltGr is Ctrl+Alt on Windows, so it is left to type with;
 * Option changes the key on a Mac, so the key's place counts there.
 */
export function isCommentKey(event: KeyboardEvent): boolean {
  return (
    commandKey(event) &&
    event.altKey &&
    !event.shiftKey &&
    !event.getModifierState('AltGraph') &&
    (event.key.toLowerCase() === 'm' || (isMac() && event.code === 'KeyM'))
  );
}
