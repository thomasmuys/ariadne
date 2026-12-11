import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import { createMenu, placeMenu, type MenuChoice } from '../../menu-button.ts';
import type { FileTree } from './tree.ts';
import { latestAnswer } from '../../latest-answer.ts';

export interface FolderMenuOptions {
  api: Pick<AriadneBridge, 'call'>;
  tree: FileTree;
  projectId(): string;
  onError(error: unknown): void;
}

/**
 * The right-click menu of a folder in the Files tree: Leave out of search,
 * or Search it again for a folder search leaves out. The context menu key
 * and Shift+F10 open it too.
 */
export function createFolderMenu({
  api,
  tree,
  projectId,
  onError,
}: FolderMenuOptions): {
  element: HTMLElement;
  /** Closes the menu and drops answers to choices made in it. */
  close(): void;
} {
  const element = el('div', { className: 'menu file-folder-menu' });
  element.setAttribute('aria-label', 'Folder');
  /** The folder the menu was opened on. */
  let menuFor: { path: string; leftOut: boolean } | undefined;
  /** Dropped when the view hides or shows another project. */
  const answers = latestAnswer();

  const menu = createMenu<MenuChoice>({
    menu: element,
    choices: () =>
      menuFor
        ? [
            {
              label: menuFor.leftOut
                ? 'Search it again'
                : 'Leave out of search',
            },
          ]
        : [],
    choose: () => {
      if (!menuFor) return;
      const { path, leftOut } = menuFor;
      const mine = answers.last();
      // Focus goes back to the folder, which the reload keeps.
      tree.folderButton(path)?.focus();
      api
        .call('projectFiles.leaveOut', {
          projectId: projectId(),
          path,
          leftOut: !leftOut,
        })
        .then(() => {
          if (!mine.stale()) tree.reload();
        }, onError);
    },
    // Looked up by path: a reload may have replaced the row.
    opener: () => (menuFor ? tree.folderButton(menuFor.path) : undefined),
  });

  tree.element.addEventListener('contextmenu', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const folder = tree.folderAt(target);
    const button = folder && tree.folderButton(folder.path);
    if (!folder || !button) return;
    event.preventDefault();
    menu.close(false);
    menuFor = folder;
    menu.open();
    // The keyboard's menu key fires this too, with no pointer (detail 0).
    placeMenu(element, button, event.detail === 0 ? undefined : event);
  });

  return {
    element,
    close() {
      answers.drop();
      menu.close(false);
    },
  };
}
