import type { OpenPage } from './conversations/assistant-panel.ts';
import type { Shell } from './shell.ts';

/**
 * The open page as the assistant panel offers it: `title` as typed, and the
 * selected text when there is any.
 */
export function openPageContext(
  shell: Pick<Shell, 'current'>,
  title: string,
): OpenPage | undefined {
  const { current } = shell;
  if (!current) return undefined;
  const { editor } = current;
  const { from, to } = editor.state.selection;
  return {
    id: current.id,
    title,
    selection:
      from === to ? undefined : editor.state.doc.textBetween(from, to, '\n\n'),
  };
}
