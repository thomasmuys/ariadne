import { didAction } from './tips/actions.ts';
import { fileUrl, type FileId } from '@ariadne/contracts';
import {
  dismissLinkMenu,
  dismissSlashMenu,
  dismissTaskMenu,
  runSlashCommand,
  slashCommands,
  toBase64,
  type Editor,
  type EmbedKind,
  type PageEditorOptions,
} from '@ariadne/editor';
import { createEmbedPrompt } from './embed-prompt.ts';
import {
  createFileArchive,
  FILE_ARCHIVE_COMMAND,
} from './file-archive/file-archive.ts';
import { uploadFile } from './file-upload.ts';
import { prepareImage } from './images.ts';
import { $, type Shell } from './shell.ts';
import { createSlashMenu } from './slash-menu.ts';
import { createPageOutline } from './page-outline/page-outline.ts';

/**
 * What the page editor needs besides the page: storing, picking and opening
 * images and other files, the slash menu, the prompt for an address to
 * embed, and the page's outline.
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

  /** Opens the file picker for the slash menu's Image or File; none if cancelled. */
  function chooseFiles(accept: 'image' | 'any'): Promise<File[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      if (accept === 'image') input.accept = 'image/*';
      input.multiple = true;
      input.addEventListener('change', () => resolve([...(input.files ?? [])]));
      input.addEventListener('cancel', () => resolve([]));
      input.click();
    });
  }

  const openFile = (file: { id: FileId; name: string }) =>
    shell.run(shell.api.openFile(file));
  const archive = createFileArchive({ api: shell.api, openFile });
  document.body.append(archive.element);
  shell.commands.add({
    id: FILE_ARCHIVE_COMMAND,
    title: 'Open File archive',
    keywords: ['files', 'unused', 'images', 'attachments', 'delete', 'storage'],
    enabled: () => shell.connected,
    run: () => archive.browse(),
  });

  /** Everything the editors need to take, pick and open files. */
  const fileOptions = {
    uploadImage,
    uploadFile: (file: File) =>
      uploadFile(shell.api, file).catch((error: unknown) => {
        shell.showError(error);
        return undefined;
      }),
    openFile,
    openProjectFile: (path: string) =>
      shell.run(shell.api.openProjectFile({ path, show: false })),
    chooseFiles,
    chooseArchivedFile: () => archive.pick(),
    onImageError: (error: unknown) => shell.showError(error),
  } satisfies Partial<PageEditorOptions>;

  const slashMenu = createSlashMenu({
    root: $('#slash-menu'),
    commands: () => (shell.current ? slashCommands(shell.current.editor) : []),
    choose: (command, query) => {
      if (shell.current) {
        runSlashCommand(shell.current.editor, query.range, command.id);
        didAction('slash-menu-used');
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

  const outline = createPageOutline({
    button: $<HTMLButtonElement>('#page-outline-button'),
    root: $('#page-outline'),
    page: $('#page'),
    scroller: $('main'),
  });

  return { fileOptions, slashMenu, embedPrompt, askEmbedUrl, outline };
}

export type EditorTools = ReturnType<typeof createEditorTools>;

/**
 * Leaving the page editor (`element`) closes its menus, as Escape does; the
 * menus themselves keep the editor focused.
 */
export function closeMenusOnLeave(
  shell: Shell,
  element: HTMLElement,
  menus: readonly { hide(): void }[],
): void {
  element.addEventListener('focusout', () => {
    const editor = shell.current?.editor;
    if (editor) {
      dismissLinkMenu(editor);
      dismissTaskMenu(editor);
      dismissSlashMenu(editor);
    }
    for (const menu of menus) menu.hide();
  });
}
