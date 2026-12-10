import type { PageContext } from './ai-panel.ts';
import type { Shell } from './shell.ts';

/**
 * The open page as the AI panel sends it: `title` as typed, its text, and
 * the selected text when there is any.
 */
export function openPageContext(
  shell: Pick<Shell, 'current'>,
  title: string,
): PageContext | undefined {
  const { current } = shell;
  if (!current) return undefined;
  const { editor } = current;
  const { from, to } = editor.state.selection;
  return {
    id: current.id,
    title,
    text: editor.getText({ blockSeparator: '\n\n' }),
    selection:
      from === to ? undefined : editor.state.doc.textBetween(from, to, '\n\n'),
  };
}
