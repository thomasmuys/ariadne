import type {
  MailFolder,
  MailFolderInfo,
  MailFolderRole,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { createMenuButton, type MenuChoice } from '../menu-button.ts';
import { didAction } from '../tips/actions.ts';
import type { MailAct } from './message-moves.ts';

/** What the reader's move buttons need from the Mail view. */
export interface MoveActions {
  /** Archives, deletes, moves to a folder or marks unread the conversation. */
  act(act: MailAct, id: number): void;
  /** The account's folders, for Move to…. */
  folders(): readonly MailFolderInfo[];
}

interface FolderChoice extends MenuChoice {
  id: number;
}

/**
 * The folders a conversation in `current` can move to: every one that can
 * hold mail but its own, well-known ones first, the user's own indented
 * under their parents.
 */
export function moveChoices(
  folders: readonly MailFolderInfo[],
  current: MailFolder,
): FolderChoice[] {
  const targets = folders.filter(
    (folder) => folder.selectable && folder.key !== current,
  );
  return targets.map((folder, at) => {
    const own = folder.role === null;
    const firstOwn = own && targets.slice(0, at).every((f) => f.role !== null);
    return {
      id: folder.id,
      label: `${'  '.repeat(folder.depth)}${folder.name}`,
      ...(firstOwn && at > 0 ? { separator: true } : {}),
    };
  });
}

/** The role of `folder`, if it has one. */
function roleOf(
  actions: MoveActions,
  folder: MailFolder,
): MailFolderRole | null | undefined {
  if (folder === 'inbox') return 'inbox';
  return actions.folders().find((each) => each.key === folder)?.role;
}

/**
 * Archive, Delete, Move to… and Mark unread for the conversation `id`,
 * listed in `folder`, each with its key in the tooltip. Archive hides in
 * the archive and Delete in the Trash, where they would do nothing.
 */
export function createMoveButtons(
  id: number,
  folder: MailFolder,
  actions: MoveActions,
): { buttons: HTMLElement[]; open(): void } {
  const make = (text: string, act: MailAct, title: string) =>
    button(
      text,
      () => {
        didAction('mail-button-used');
        actions.act(act, id);
      },
      { className: 'quiet small', title },
    );
  const role = roleOf(actions, folder);
  const moveButton = button('Move to…', () => undefined, {
    className: 'quiet small',
    title: 'Move the conversation to another folder (V)',
  });
  const menu = el('div', { className: 'menu mail-move-menu', hidden: true });
  const dropdown = createMenuButton({
    button: moveButton,
    menu,
    choices: () => moveChoices(actions.folders(), folder),
    choose: (choice) => {
      didAction('mail-button-used');
      actions.act({ folder: choice.id }, id);
    },
    label: 'Move to',
    floating: true,
    // Over the reader it acts on, never past its edge.
    within: () => moveButton.closest('.mail-pane'),
  });
  const buttons = [
    ...(role === 'archive'
      ? []
      : [
          make(
            'Archive',
            'archive',
            'Move the conversation to the account’s archive (E)',
          ),
        ]),
    ...(role === 'trash'
      ? []
      : [
          make(
            'Delete',
            'trash',
            'Move the conversation to the account’s Trash (Delete)',
          ),
        ]),
    // The menu right after its button, so Tab leaves it for the next one.
    el('span', {}, moveButton, menu),
    make(
      'Mark unread',
      'unread',
      'Mark the conversation unread here and on the server (U)',
    ),
  ];
  return {
    buttons,
    open() {
      if (!dropdown.isOpen) moveButton.click();
    },
  };
}
