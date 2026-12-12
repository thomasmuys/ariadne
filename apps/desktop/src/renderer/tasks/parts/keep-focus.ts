import { isTextField } from '../../dom.ts';

/**
 * Notes where the keyboard is inside `root` before a redraw and returns
 * what puts it back: on the control of the same focus key (`focusKey`
 * draws its row if a long list left it out), with a text field's caret
 * where it was, else on `fallback` when nothing took the focus.
 */
export function keepFocus(
  root: HTMLElement,
  focusKey: (key: string) => boolean,
  fallback: () => void,
): () => void {
  const active = document.activeElement as HTMLElement | null;
  const focus = root.contains(active) ? active?.dataset.focusKey : undefined;
  // Only text fields have a caret; a checkbox throws on setSelectionRange.
  const caret =
    isTextField(active) && active.selectionStart !== null
      ? [active.selectionStart, active.selectionEnd]
      : undefined;
  return () => {
    if (!focus) return;
    const target = focusKey(focus) ? document.activeElement : null;
    if (isTextField(target) && caret) {
      target.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
    } else if (document.activeElement === document.body) fallback();
  };
}
