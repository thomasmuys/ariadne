import {
  folderIdOf,
  type MailFolder,
  type MailFolderInfo,
  type MailFolderRole,
  type MailStatus,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import type { LatestAnswer, LatestAnswerPer } from '../latest-answer.ts';
import { INBOX_EMPTY, type MailLayout } from './layout.ts';
import {
  isFolder,
  LATER_LISTS,
  olderLeft,
  type LaterList,
  type MailList,
} from './folder-list.ts';
import { drawDrafts, type DraftState } from './view-drafts.ts';
import { laterCounts, type LaterState } from './view-later.ts';

/** What Snoozed and Scheduled say while they hold nothing. */
const LATER_EMPTY: Record<LaterList, string> = {
  snoozed:
    'Nothing is snoozed. Press H on a conversation to take it out of the inbox until later.',
  scheduled:
    'Nothing is scheduled. Use Send later in a reply or a new mail to send it at a time you pick.',
};

/** The parts of the Mail view's state that folders change. */
export interface FolderState {
  visible: boolean;
  folders: MailFolderInfo[];
  /** The list the column shows: a folder, or Snoozed or Scheduled. */
  folder: MailList;
  /** Why the shown folder could not be read from the server. */
  folderProblem: string | undefined;
  /** Older messages of the shown folder are being fetched. */
  paging: boolean;
  openId: number | undefined;
  messages: unknown[];
}

/** The shown folder's role, if it has one. */
function shownRole(state: FolderState): MailFolderRole | null | undefined {
  return state.folders.find((folder) => folder.key === state.folder)?.role;
}

/** Whether `shown`, an account folder other than the inbox, left the server. */
const isGone = (shown: MailList, folders: readonly { key: string }[]) =>
  isFolder(shown) &&
  shown !== 'inbox' &&
  !folders.some((folder) => folder.key === shown);

/** What the list says when the shown folder or list holds nothing. */
function emptyText(
  folder: MailList,
  name = 'this folder',
  status: MailStatus | undefined,
): string {
  if (!isFolder(folder)) return LATER_EMPTY[folder];
  if (folder === 'inbox') return INBOX_EMPTY;
  return status?.loading?.folder === folder
    ? `Reading ${name} from the server…`
    : `Nothing in ${name}.`;
}

/**
 * Draws the folder list, the shown folder's head and foot, the drafts
 * written here (above the inbox and in Drafts alike) and what an empty
 * folder says. `shows` says whether the folders show at all.
 */
export function drawFolders(
  layout: MailLayout,
  state: FolderState &
    DraftState &
    LaterState & { status: MailStatus | undefined },
  shows: boolean,
): void {
  const { status, folder, drafts, messages } = state;
  const shown = state.folders.find((each) => each.key === folder);
  layout.folders.render({
    folders: state.folders,
    current: folder,
    later: laterCounts(state),
    drafts: drafts.length,
    loading: status?.loading,
    problem: state.folderProblem,
    paging: state.paging,
  });
  const inDrafts = shown?.role === 'drafts';
  drawDrafts(layout, state, shows && (folder === 'inbox' || inDrafts));
  const inScheduled = folder === 'scheduled';
  layout.scheduled.render(shows && inScheduled ? state.scheduled : []);
  layout.empty.say(emptyText(folder, shown?.name, status));
  // Drafts written here fill an otherwise empty Drafts folder.
  const filled =
    messages.length > 0 ||
    (inDrafts && drafts.length > 0) ||
    (inScheduled && state.scheduled.length > 0);
  layout.empty.show(shows && !filled);
}

/**
 * The folder list and moving between folders in the Mail view. Opening a
 * folder shows what Ariadne keeps of it at once, then reads it from the
 * server in the background; the host's `mail.changed` events show how far
 * that got. Each kind of request has its own `latestAnswer`, so an answer
 * for a folder the user left never lands in the one they are in.
 */
export function folderLoads({
  api,
  state,
  answers,
  layout,
  render,
  loadList,
}: {
  api: Pick<AriadneBridge, 'call'>;
  state: FolderState;
  answers: {
    folders: LatestAnswer;
    list: LatestAnswer;
    message: LatestAnswer;
    read: LatestAnswerPer<MailFolder>;
  };
  layout(): MailLayout;
  render(): void;
  loadList(): Promise<void>;
}) {
  let loaded: () => void = () => undefined;
  /** Settles once a folder list arrived, so roles are known. */
  const firstList = new Promise<void>((resolve) => (loaded = resolve));

  async function loadFolders(): Promise<void> {
    const asked = answers.folders.ask();
    try {
      const next = await api.call('mail.folders');
      if (asked.stale()) return;
      const was = state.folders.find((f) => f.key === state.folder);
      state.folders = next;
      if (isGone(state.folder, next)) leaveGone(was?.name);
      else render();
    } finally {
      // Once the list is in place; one that fails still lets a waiting
      // conversation show.
      loaded();
    }
  }

  /** The shown folder went from the server: back to the inbox, saying so. */
  function leaveGone(name: string | undefined): void {
    void open('inbox');
    state.folderProblem = `${name ?? 'That folder'} is no longer on the mail server.`;
    render();
  }

  /** The id of the shown folder on the server, if it is a browsed one. */
  const shownId = () =>
    state.folders.find((folder) => folder.key === state.folder)?.id;

  /**
   * Reads the shown folder from the server, a page of older messages with
   * `more`; the list and counts load again once it is done.
   */
  async function read(more = false): Promise<void> {
    const key = state.folder;
    const id = shownId();
    if (!isFolder(key) || folderIdOf(key) === undefined || id === undefined)
      return;
    const asked = answers.read.ask(key);
    if (more) state.paging = true;
    state.folderProblem = undefined;
    render();
    try {
      await api.call('mail.openFolder', { id, ...(more ? { more } : {}) });
      if (asked.stale()) return;
    } catch (error) {
      if (asked.stale()) return;
      const name = state.folders.find((f) => f.key === key)?.name ?? 'It';
      state.folderProblem = `${name} could not be read: ${errorText(error)}`;
    } finally {
      if (!asked.stale()) state.paging = false;
    }
    render();
    await Promise.all([loadList(), loadFolders()]);
  }

  function open(
    key: MailList,
    { keepOpen = false }: { keepOpen?: boolean } = {},
  ): Promise<void> {
    if (key === state.folder) return Promise.resolve();
    answers.list.drop();
    if (isFolder(state.folder)) answers.read.drop(state.folder);
    state.folder = key;
    state.messages = [];
    state.folderProblem = undefined;
    state.paging = false;
    if (!keepOpen && state.openId !== undefined) {
      answers.message.drop();
      state.openId = undefined;
      layout().reader.show({ kind: 'none' });
    }
    render();
    return loadList().then(() => read());
  }

  /** A page of older messages, once the list's end comes into view. */
  function more(): void {
    const folder = state.folders.find((f) => f.key === state.folder);
    if (state.paging || !folder || !olderLeft(folder)) return;
    void read(true);
  }

  return {
    loadFolders,
    read,
    open,
    /** Settles once the folders are known; at once after the first list. */
    known: () => firstList,
    /** What the layout's parts call. */
    actions: (onError: (error: unknown) => void) => ({
      openFolder: (key: MailList) => void open(key).catch(onError),
      moreFolder: more,
      // Sent and Drafts hold the user's own mail: rows name whom it went to.
      toLine: () => {
        const role = shownRole(state);
        return role === 'sent' || role === 'drafts';
      },
      folders: () => state.folders,
    }),
    /** Whether the account has a folder for `role`, as of the last check. */
    has: (role: MailFolderRole) =>
      role === 'inbox' || state.folders.some((f) => f.role === role),
    /** Shows the account's folder for `role`, with the keyboard on its row. */
    goTo(role: MailFolderRole, onError: (error: unknown) => void): void {
      const found = state.folders.find((f) => f.role === role);
      const key = role === 'inbox' ? 'inbox' : found?.key;
      if (key !== undefined) void open(key).catch(onError);
      layout().folders.focusCurrent();
    },
    /** Shows Snoozed or Scheduled, with the keyboard on its row. */
    goToList(list: LaterList, onError: (error: unknown) => void): void {
      if (!LATER_LISTS.some((each) => each.key === list)) return;
      void open(list).catch(onError);
      layout().folders.focusCurrent();
    },
  };
}
