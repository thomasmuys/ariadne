import {
  MAX_MAIL_FOLDER_MESSAGES,
  type MailFolder,
  type MailFolderInfo,
  type MailFolderRole,
  type MailStatus,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { createPicker } from '../picker/picker.ts';

/** What a folder row counts: unread mail, or for Drafts every draft. */
export function folderCount(
  folder: Pick<MailFolderInfo, 'role' | 'unread' | 'total'>,
  drafts: number,
): number {
  return folder.role === 'drafts' ? folder.total + drafts : folder.unread;
}

/** The words a screen reader hears for a folder's row. */
export function folderLabel(
  folder: Pick<MailFolderInfo, 'name' | 'role' | 'unread' | 'total'>,
  drafts: number,
): string {
  const count = folderCount(folder, drafts);
  if (count === 0) return folder.name;
  const what = folder.role === 'drafts' ? 'drafts' : 'unread';
  return `${folder.name}, ${count} ${what}`;
}

/** What the line above the list says while a folder is read from the server. */
export function loadingText(
  name: string,
  loading: NonNullable<MailStatus['loading']>,
): string {
  const { done, of } = loading;
  return `Reading ${name} from the server… ${done.toLocaleString()} of ${of.toLocaleString()}`;
}

/** Whether a page more of older messages can still come in. */
export function olderLeft(
  folder: Pick<MailFolderInfo, 'listed' | 'total'>,
): boolean {
  return folder.listed < Math.min(folder.total, MAX_MAIL_FOLDER_MESSAGES);
}

/** What the end of a folder's list says, and whether older mail is left. */
export function moreText(folder: Pick<MailFolderInfo, 'listed' | 'total'>): {
  text: string;
  more: boolean;
} {
  const more = olderLeft(folder);
  const shown = `Showing the newest ${folder.listed.toLocaleString()} of ${folder.total.toLocaleString()} messages.`;
  if (more) return { text: shown, more };
  // Ariadne keeps at most this many of a folder; older mail stays on the server.
  const capped =
    folder.total > folder.listed && folder.listed >= MAX_MAIL_FOLDER_MESSAGES;
  return {
    text: capped
      ? `${shown} Older mail stays on the server; your mail app can show it.`
      : '',
    more,
  };
}

/** The roles the folder list can go to from the palette, with their words. */
export const FOLDER_COMMANDS: readonly [MailFolderRole, string][] = [
  ['inbox', 'Inbox'],
  ['drafts', 'Drafts'],
  ['sent', 'Sent'],
  ['archive', 'Archive'],
  ['trash', 'Trash'],
];

export interface FolderList {
  /** The column of folders beside the list. */
  readonly element: HTMLElement;
  /** The folder's name, a picker in narrow windows, and how far it loaded. */
  readonly head: HTMLElement;
  /** Under the list: how much of the folder shows, and Show older messages. */
  readonly foot: HTMLElement;
  render(view: {
    folders: readonly MailFolderInfo[];
    current: MailFolder;
    /** New mail kept as drafts in Ariadne, which Drafts counts too. */
    drafts: number;
    loading: MailStatus['loading'];
    /** Why the folder could not be read, if it couldn't. */
    problem: string | undefined;
    /** Older messages are being fetched. */
    paging: boolean;
  }): void;
  /** Puts the keyboard on the current folder's row. */
  focusCurrent(): void;
}

/** The shown folder's name, its picker for narrow windows, and its loading line. */
function folderHead(open: (folder: MailFolder) => void) {
  const title = el('h2', {
    className: 'mail-folder-title',
    textContent: 'Inbox',
  });
  const picker = createPicker({
    className: 'field small mail-folder-picker',
    label: 'Folder',
  });
  picker.addEventListener('change', () => open(picker.value as MailFolder));
  const progress = el('p', { className: 'mail-folder-progress' });
  progress.setAttribute('role', 'status');
  return {
    head: el('div', { className: 'mail-folder-head' }, title, picker, progress),
    render({
      folders,
      current: shown,
      drafts,
      problem,
      loading,
    }: Omit<Parameters<FolderList['render']>[0], 'paging'>): void {
      const name = folders.find((f) => f.key === shown)?.name ?? 'Inbox';
      title.textContent = name;
      picker.setChoices(
        folders
          .filter((folder) => folder.selectable)
          .map((folder) => {
            const count = folderCount(folder, drafts);
            return {
              value: folder.key,
              text: `${'  '.repeat(folder.depth)}${folder.name}${count > 0 ? ` (${count})` : ''}`,
              shown: folder.name,
            };
          }),
      );
      if (picker.value !== shown) picker.value = shown;
      progress.textContent =
        problem ??
        (loading?.folder === shown ? loadingText(name, loading) : '');
      progress.dataset['problem'] = String(problem !== undefined);
    },
  };
}

/** Under the list: how much of the folder shows, and Show older messages. */
function folderFoot(more: () => void) {
  const text = el('span');
  const older = button('Show older messages', () => more(), {
    className: 'quiet small',
  });
  const foot = el(
    'div',
    { className: 'mail-folder-foot', hidden: true },
    text,
    older,
  );
  return {
    foot,
    render(folder: MailFolderInfo | undefined, paging: boolean): void {
      const end = folder ? moreText(folder) : { text: '', more: false };
      const hadFocus = foot.contains(document.activeElement);
      foot.hidden = !end.text;
      older.hidden = !end.more;
      text.textContent = end.text;
      older.textContent = paging
        ? 'Loading older messages…'
        : 'Show older messages';
      older.setAttribute('aria-disabled', String(paging));
      // Every message shows now: the keyboard goes to the list's end.
      if (hadFocus && older.hidden)
        [
          ...(foot.parentElement?.querySelectorAll<HTMLElement>('.mail-item') ??
            []),
        ]
          .at(-1)
          ?.focus();
    },
  };
}

/**
 * The account's folders beside the message list: Inbox, Drafts, Sent,
 * Archive, Trash, then the user's own indented under their parents, each
 * with its unread count. Up and Down move between them. Rows are kept and
 * changed in place, so a count that changes never replaces the row under
 * the pointer or the keyboard. Below 900 px the column hides and the head
 * offers the same folders in a picker.
 */
export function createFolderList({
  open,
  more,
}: {
  open(folder: MailFolder): void;
  /** Fetches a page of older messages of the current folder. */
  more(): void;
}): FolderList {
  const list = el('ul', { className: 'mail-folders-list' });
  const element = el('nav', { className: 'mail-folders' }, list);
  element.setAttribute('aria-label', 'Mail folders');
  const rows = new Map<string, HTMLButtonElement>();
  let order = '';
  let current: MailFolder = 'inbox';

  const top = folderHead(open);
  const end = folderFoot(more);
  function row(folder: MailFolderInfo): HTMLButtonElement {
    const name = el('span', {
      className: 'mail-folder-name',
      textContent: folder.name,
    });
    const count = el('span', { className: 'mail-folder-count' });
    const item = el(
      'button',
      { type: 'button', className: 'mail-folder' },
      name,
      count,
    );
    item.dataset['folder'] = folder.key;
    item.style.setProperty('--depth', String(folder.depth));
    item.addEventListener('click', () => open(folder.key));
    return item;
  }

  /** Builds the rows again only when the folders themselves changed. */
  function build(folders: readonly MailFolderInfo[]): void {
    const next = folders
      .map((f) => `${f.key}:${f.name}:${f.depth}:${f.selectable}`)
      .join('|');
    if (next === order) return;
    order = next;
    const hadFocus = element.contains(document.activeElement);
    rows.clear();
    list.replaceChildren(
      ...folders.map((folder) => {
        if (!folder.selectable) {
          const label = el('span', {
            className: 'mail-folder mail-folder-parent',
            textContent: folder.name,
          });
          label.style.setProperty('--depth', String(folder.depth));
          return el('li', {}, label);
        }
        const item = row(folder);
        rows.set(folder.key, item);
        return el('li', {}, item);
      }),
    );
    if (hadFocus) rows.get(current)?.focus();
  }

  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...rows.values()];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    event.preventDefault();
    buttons[event.key === 'ArrowDown' ? at + 1 : at - 1]?.focus();
  });

  return {
    element,
    head: top.head,
    foot: end.foot,
    render({ folders, current: shown, drafts, loading, problem, paging }) {
      current = shown;
      build(folders);
      for (const folder of folders) {
        const item = rows.get(folder.key);
        if (!item) continue;
        const count = folderCount(folder, drafts);
        const countText = item.querySelector('.mail-folder-count');
        if (countText)
          countText.textContent = count > 0 ? count.toLocaleString() : '';
        item.dataset['unread'] = String(folder.role !== 'drafts' && count > 0);
        item.setAttribute('aria-label', folderLabel(folder, drafts));
        item.setAttribute('aria-current', String(folder.key === shown));
      }
      const open = folders.find((folder) => folder.key === shown);
      top.render({ folders, current: shown, drafts, problem, loading });
      end.render(open && shown !== 'inbox' ? open : undefined, paging);
    },
    focusCurrent() {
      (rows.get(current) ?? rows.values().next().value)?.focus();
    },
  };
}
