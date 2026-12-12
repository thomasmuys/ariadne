import {
  canInsertMath,
  insertMath,
  SLASH_COMMANDS,
  type Editor,
} from '@ariadne/editor';
import type { CommandRegistry } from './commands/registry.ts';

/** Ctrl+K borrows focus to search, then restores it before running a command. */
export function addEquationCommands(
  commands: CommandRegistry,
  origin: () => HTMLElement | null,
  editors: () => readonly (Editor | undefined)[],
): void {
  const target = () => {
    const focus = origin() ?? document.activeElement;
    return editors().find(
      (editor) => editor && !editor.isDestroyed && editor.view.dom === focus,
    );
  };
  for (const { id, title, keywords } of SLASH_COMMANDS) {
    if (id !== 'math' && id !== 'inlineMath' && id !== 'diagram') continue;
    commands.add({
      id: 'editor.' + id,
      title: 'Insert ' + title.toLowerCase(),
      keywords,
      enabled() {
        const editor = target();
        return editor !== undefined && canInsertMath(editor, id);
      },
      run() {
        const editor = target();
        if (editor) insertMath(editor, id);
      },
    });
  }
}
