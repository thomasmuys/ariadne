import type { MailDraft, MailLogin } from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { createEmptyState, type EmptyState } from '../empty-state.ts';
import { createViewHead } from '../view-head.ts';
import {
  createComposeBox,
  type ComposeActions,
  type ComposeBox,
} from './compose-box.ts';
import { createConnectForm, type ConnectForm } from './connect-form.ts';
import { createDraftList, type DraftList } from './draft-list.ts';
import {
  createFolderList,
  type FolderList,
  type MailList,
} from './folder-list.ts';
import { createInboxList, type InboxList } from './inbox-list.ts';
import { createUndoBar, type UndoBar } from './message-moves.ts';
import { createReader, type Reader, type ReaderActions } from './reader.ts';
import {
  createScheduledList,
  type ScheduledActions,
  type ScheduledList,
} from './scheduled-list.ts';

/** What the list says when the inbox holds nothing. */
export const INBOX_EMPTY = 'Your inbox is empty. New mail shows here.';

/** What the user can do in the Mail view, for its parts to call. */
export interface MailActions
  extends ReaderActions, ComposeActions, ScheduledActions {
  check(): void;
  /** Starts a new mail in place of the open message. */
  compose(): void;
  /** Shows a kept draft in the new mail box. */
  openDraft(draft: MailDraft): void;
  /** Labels unread mail with AI; resolves with what to tell the user. */
  triage(): Promise<string>;
  disconnect(): void;
  connect(login: MailLogin): Promise<void>;
  /** Signs in with Microsoft in the browser; resolves once connected. */
  signInWithMicrosoft(): Promise<void>;
  cancelMicrosoft(): Promise<void>;
  /** Shows the connect form again over a failing account, or hides it. */
  reconnect(shown: boolean): void;
  open(id: number): void;
  /** Shows another folder's mail, or Snoozed or Scheduled. */
  openFolder(folder: MailList): void;
  /** Fetches a page of older messages of the shown folder. */
  moreFolder(): void;
  /** The shown folder holds the user's own mail: rows name whom it went to. */
  toLine(): boolean;
}

export interface MailLayout {
  title: HTMLHeadingElement;
  word: HTMLElement;
  /** Says what a header action did. */
  note: HTMLElement;
  newMail: HTMLButtonElement;
  accountButtons: HTMLButtonElement[];
  loading: HTMLElement;
  connectArea: HTMLElement;
  cancel: HTMLButtonElement;
  form: ConnectForm;
  problem: HTMLElement;
  problemText: HTMLElement;
  reconnect: HTMLButtonElement;
  columns: HTMLElement;
  folders: FolderList;
  list: InboxList;
  drafts: DraftList;
  scheduled: ScheduledList;
  empty: EmptyState;
  reader: Reader;
  compose: ComposeBox;
  undo: UndoBar;
}

/** The Triage button, busy while the host works through the inbox. */
function triageButton(actions: MailActions, note: HTMLElement) {
  const triage = button(
    'Triage',
    () => {
      if (triage.getAttribute('aria-disabled') === 'true') return;
      triage.setAttribute('aria-disabled', 'true');
      triage.textContent = 'Triaging…';
      void actions
        .triage()
        .then((outcome) => (note.textContent = outcome))
        .finally(() => {
          triage.removeAttribute('aria-disabled');
          triage.textContent = 'Triage';
        });
    },
    {
      className: 'quiet small',
      title:
        'Label unread mail as Needs reply, FYI or Newsletter with a one-line summary, using the project’s AI model',
    },
  );
  return triage;
}

function headParts(actions: MailActions) {
  const word = el('span', { className: 'mail-status' });
  word.setAttribute('role', 'status');
  const note = el('span', { className: 'mail-triage-note' });
  note.setAttribute('role', 'status');
  const triage = triageButton(actions, note);
  const newMail = button('New mail', () => actions.compose(), {
    className: 'quiet small',
    title: 'Write a new mail (C)',
  });
  const check = button('Check now', () => actions.check(), {
    className: 'quiet small',
  });
  const disconnect = button('Disconnect', () => undefined, {
    className: 'quiet small danger',
  });
  armOnce(disconnect, {
    armedText: 'Disconnect?',
    armedLabel: 'Disconnect, press again to forget this account in Ariadne',
    onConfirm: () => actions.disconnect(),
  });
  const head = createViewHead(note, word, newMail, triage, check, disconnect);
  head.title.textContent = 'Mail';
  return {
    head,
    word,
    note,
    newMail,
    accountButtons: [newMail, triage, check, disconnect],
  };
}

/**
 * Builds the Mail view in `root`: a header with the account's actions, the
 * connect form, and the inbox beside the open message.
 */
export function createMailLayout(
  root: HTMLElement,
  actions: MailActions,
): MailLayout {
  const { head, word, note, newMail, accountButtons } = headParts(actions);
  const form = createConnectForm(actions);
  const cancel = button('Cancel', () => actions.reconnect(false));
  const problemText = el('span');
  const reconnect = button(
    'Connect again',
    () => {
      actions.reconnect(true);
      form.focus();
    },
    { className: 'small' },
  );
  const problem = el(
    'div',
    { className: 'mail-problem', hidden: true },
    problemText,
    reconnect,
  );
  problem.setAttribute('role', 'alert');
  const list = createInboxList({
    area: root,
    open: actions.open,
    me: actions.me,
    toLine: actions.toLine,
  });
  const folders = createFolderList({
    open: actions.openFolder,
    more: actions.moreFolder,
  });
  // A huge folder pages in as its end scrolls into view.
  list.element.addEventListener('scroll', () => {
    const side = list.element;
    if (folders.foot.hidden) return;
    if (side.scrollTop + side.clientHeight >= side.scrollHeight - 200)
      actions.moreFolder();
  });
  const empty = createEmptyState({
    text: INBOX_EMPTY,
    compact: true,
    hidden: true,
  });
  const undo = createUndoBar(() => list.focusCurrent());
  const drafts = createDraftList({
    area: root,
    open: actions.openDraft,
    away: () => list.focusCurrent(),
  });
  const scheduled = createScheduledList({
    area: root,
    actions,
    away: () => folders.focusCurrent(),
  });
  list.element.prepend(folders.head, drafts.element, scheduled.element);
  list.element.append(folders.foot, empty.element, undo.element);
  const reader = createReader(actions);
  reader.show({ kind: 'none' });
  const compose = createComposeBox(actions);
  compose.element.hidden = true;
  const columns = el(
    'div',
    { className: 'mail-columns' },
    folders.element,
    list.element,
    reader.element,
    compose.element,
  );
  const loading = el('p', {
    className: 'mail-placeholder',
    textContent: 'Loading…',
  });
  const connectArea = el(
    'div',
    { className: 'mail-connect-area' },
    form.element,
    cancel,
  );
  root.replaceChildren(head.element, loading, connectArea, problem, columns);
  return {
    title: head.title,
    word,
    note,
    newMail,
    accountButtons,
    loading,
    connectArea,
    cancel,
    form,
    problem,
    problemText,
    reconnect,
    columns,
    folders,
    list,
    drafts,
    scheduled,
    empty,
    reader,
    compose,
    undo,
  };
}
