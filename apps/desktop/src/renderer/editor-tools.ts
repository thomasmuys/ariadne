import { fileUrl } from '@ariadne/contracts';
import {
  runSlashCommand,
  slashCommands,
  toBase64,
  type Editor,
  type EmbedKind,
} from '@ariadne/editor';
import { createEmbedPrompt } from './embed-prompt.ts';
import { prepareImage } from './images.ts';
import { $, type Shell } from './shell.ts';
import { createSlashMenu } from './slash-menu.ts';

/**
 * What the page editor needs besides the page: storing and picking images,
 * the slash menu, and the prompt for an address to embed.
 */
export function createEditorTools(shell: Shell) {
  /** Stores a pasted or dropped image and returns the URL the page shows. */
  async function uploadImage(file: File): Promise<string | undefined> {
    try {
      const { type, bytes } = await prepareImage(file);
      const { id } = await shell.api.call('files.upload', {
        type,
        data: toBase64(bytes),
      });
      return fileUrl(id);
    } catch (error) {
      shell.showError(error);
      return undefined;
    }
  }

  /** Opens the file picker for the slash menu's Image; none if cancelled. */
  function chooseImages(): Promise<File[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      input.addEventListener('change', () => resolve([...(input.files ?? [])]));
      input.addEventListener('cancel', () => resolve([]));
      input.click();
    });
  }

  const slashMenu = createSlashMenu({
    root: $('#slash-menu'),
    commands: () => (shell.current ? slashCommands(shell.current.editor) : []),
    choose: (command, query) => {
      if (shell.current) {
        runSlashCommand(shell.current.editor, query.range, command.id);
      }
    },
  });

  const embedPrompt = createEmbedPrompt($<HTMLFormElement>('#embed-prompt'));

  /** Asks for the address to embed, under the cursor, then refocuses `editor`. */
  async function askEmbedUrl(
    editor: Editor,
    kind: EmbedKind,
  ): Promise<string | undefined> {
    const coords = editor.view.coordsAtPos(editor.state.selection.from);
    const url = await embedPrompt.ask(coords, kind);
    // Back to the page, unless the user moved on to another field.
    const active = document.activeElement;
    const away =
      !!active && active !== document.body && !active.closest('#embed-prompt');
    if (!editor.isDestroyed && (url || !away)) editor.commands.focus();
    return url;
  }

  return { uploadImage, chooseImages, slashMenu, embedPrompt, askEmbedUrl };
}

export type EditorTools = ReturnType<typeof createEditorTools>;
