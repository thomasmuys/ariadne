import type { Editor } from '@ariadne/editor';
import { didAction } from '../tips/actions.ts';

/** Ask AI, which the bar offers first and opens with Ctrl+Shift+J. */
export interface FormatBarAskAi {
  /** Opens Ask AI for the text selected in `editor`. */
  open(editor: Editor): void;
  /** Whether it can be asked now (it needs the host). */
  available(): boolean;
}

/** Whether `editor` has text selected, not only a cursor or a block. */
export function hasText(editor: Editor): boolean {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to, ' ', ' ').trim() !== '';
}

/**
 * Ask AI as the bar offers it: the button that leads its row, and the key
 * pressed in the text. Either puts the bar away first.
 */
export function barAskAi(
  askAi: FormatBarAskAi | undefined,
  bar: { showingFor(): Editor | undefined; dismiss(): void },
) {
  return {
    /** The button's part, for the bar's controls; none without Ask AI. */
    control: askAi && {
      available: askAi.available,
      open: () => {
        const current = bar.showingFor();
        if (!current) return;
        didAction('ask-ai-bar-used');
        bar.dismiss();
        askAi.open(current);
      },
    },
    /** Ctrl+Shift+J in `current`: Ask AI over its selected text, if any. */
    key(current: Editor, event: KeyboardEvent): void {
      if (!askAi || !hasText(current) || !askAi.available()) return;
      event.preventDefault();
      didAction('ask-ai-key-used');
      if (bar.showingFor() === current) bar.dismiss();
      askAi.open(current);
    },
  };
}
