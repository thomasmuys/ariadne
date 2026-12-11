import type { Editor } from '@ariadne/editor';
import type { CommandRegistry } from '../commands/registry.ts';
import { hasText, type FormatBarAskAi } from '../format-bar/ask-ai.ts';

/** The Ctrl+K command that opens Ask AI. */
export const ASK_AI_COMMAND = 'ask-ai.open';

/**
 * Adds Ask AI to Ctrl+K, for the text selected in whichever of `editors`
 * is on screen: the open page or a task's description.
 */
export function addAskAiCommand(
  commands: Pick<CommandRegistry, 'add'>,
  askAi: FormatBarAskAi,
  editors: () => readonly (Editor | undefined)[],
): void {
  const target = () =>
    editors().find(
      (editor): editor is Editor =>
        editor !== undefined &&
        !editor.isDestroyed &&
        editor.isEditable &&
        editor.view.dom.getClientRects().length > 0 &&
        hasText(editor),
    );
  commands.add({
    id: ASK_AI_COMMAND,
    title: 'Ask AI to rewrite the selected text',
    keywords: [
      'rewrite',
      'improve',
      'shorten',
      'translate',
      'spelling',
      'tone',
    ],
    enabled: () => askAi.available() && target() !== undefined,
    run: () => {
      const editor = target();
      if (editor) askAi.open(editor);
    },
  });
}
