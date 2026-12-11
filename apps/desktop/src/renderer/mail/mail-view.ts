import type {
  AiChoice,
  Page,
  MailConversationSummary,
  MailDraft,
  MailFolder,
  MailFolderInfo,
  MailFolderRole,
  MailReplyKind,
  MailStatus,
  MailTriageResult,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import { pastAddresses } from './address-book.ts';
import { recipientsPhrase } from './recipient-fields.ts';
import type { MainAreaView } from '../main-view.ts';
import {
  createMailLayout,
  type MailActions,
  type MailLayout,
} from './layout.ts';
import { drawFolders, folderLoads } from './folder-loads.ts';
import { accountActions, attachmentActions } from './view-actions.ts';
import {
  createMessageActs,
  listenForMailKeys,
  type MailAct,
} from './message-moves.ts';
import { listenForReplyKeys } from './reply-keys.ts';
import { mailScreen, statusProblem, statusWord } from './status-line.ts';
import { ReadMarks } from './read-marks.ts';
import {
  latestAnswer,
  latestAnswerPer,
  type LatestAnswer,
} from '../latest-answer.ts';
import { draftActions } from './view-drafts.ts';
import { inboxLoads } from './inbox-loads.ts';

export interface MailViewOptions {
  /** The empty `<section>` the view is drawn in. */
  root: HTMLElement;
  api: Pick<
    AriadneBridge,
    | 'call'
    | 'onHostEvent'
    | 'connectMail'
    | 'signInWithMicrosoft'
    | 'cancelMicrosoftSignIn'
    | 'disconnectMail'
    | 'openMailAttachment'
    | 'saveMailAttachment'
  >;
  openTask(taskId: string): void;
  /** Every page, as the sidebar shows them, for Add to page…. */
  pages(): readonly Page[];
  /** The project a new page joins, if one is chosen. */
  project(): string | undefined;
  /** The view made a page: the sidebar should show it. */
  onPageCreated(): void;
  openPage(id: string): void;
  /** The model triage and drafts use: the project's, else the last one used. */
  aiChoice(): AiChoice;
  onError(error: unknown): void;
}

/** What to tell the user after a press of Triage. */
export function triageOutcome({
  triaged,
  skipped,
  error,
}: MailTriageResult): string {
  const parts = [
    triaged === 0 && !error && skipped === 0
      ? 'No unread mail to triage.'
      : `Triaged ${triaged} ${triaged === 1 ? 'message' : 'messages'}.`,
    skipped > 0 ? `${skipped} could not be read; try again later.` : '',
    error ?? '',
  ];
  return parts.filter(Boolean).join(' ');
}

/** What the view shows; `draw` puts it on screen. */
export interface MailState {
  visible: boolean;
  status: MailStatus | undefined;
  /** The shown folder's conversations. */
  messages: MailConversationSummary[];
  folders: MailFolderInfo[];
  /** The folder the list shows: the inbox, or a browsed one. */
  folder: MailFolder;
  /** Why the shown folder could not be read from the server. */
  folderProblem: string | undefined;
  /** Older messages of the shown folder are being fetched. */
  paging: boolean;
  /** Open Move to… once the conversation being opened shows (V on a row). */
  moveWhenOpen: boolean;
  /** New mail kept as drafts, newest first. */
  drafts: MailDraft[];
  /** The open conversation. */
  openId: number | undefined;
  /** A new mail shows in place of the open message. */
  composing: boolean;
  /** Put the keyboard in the new mail once it shows. */
  focusCompose: boolean;
  reconnecting: boolean;
  /** Messages opened or marked unread here, kept so over older lists. */
  marks: ReadMarks;
  /** Messages being moved out, kept out of any list answer meanwhile. */
  leaving: Set<number>;
}

function hiddenState(): MailState {
  return {
    visible: false,
    status: undefined,
    messages: [],
    folders: [],
    folder: 'inbox',
    folderProblem: undefined,
    paging: false,
    moveWhenOpen: false,
    drafts: [],
    openId: undefined,
    composing: false,
    focusCompose: false,
    reconnecting: false,
    marks: new ReadMarks(),
    leaving: new Set(),
  };
}

function draw(layout: MailLayout, state: MailState): void {
  const { status, reconnecting, messages } = state;
  const screen = mailScreen(status, reconnecting);
  layout.loading.hidden = screen !== 'loading';
  layout.connectArea.hidden = screen !== 'connect';
  layout.cancel.hidden = !reconnecting;
  layout.columns.hidden = screen !== 'inbox';
  const issue = screen === 'inbox' ? statusProblem(status) : undefined;
  layout.problem.hidden = issue === undefined;
  layout.problemText.textContent = issue ?? '';
  layout.word.textContent = statusWord(status);
  for (const action of layout.accountButtons) action.hidden = !status?.account;
  if (screen === 'connect') layout.form.show(status?.account ?? null);
  layout.list.render(messages, state.openId);
  drawFolders(layout, state, screen === 'inbox');
  const open = messages.find((message) => message.id === state.openId);
  if (open) layout.reader.grew(open.id, open.count);
  layout.reader.element.hidden = state.composing;
  layout.compose.element.hidden = !state.composing;
  // Without an account New mail shows the connect form; connecting then
  // must not pull the keyboard into the new mail.
  if (screen === 'connect') state.focusCompose = false;
  if (state.composing && state.focusCompose && screen === 'inbox') {
    state.focusCompose = false;
    layout.compose.focus();
  }
}

/**
 * What the user does with messages: tasks, triage and replies, the last two
 * with the model chosen at the time.
 */
function messageActions(
  api: Pick<AriadneBridge, 'call'>,
  { aiChoice, openTask }: Pick<MailViewOptions, 'aiChoice' | 'openTask'>,
): Pick<
  MailActions,
  | 'makeTask'
  | 'openTask'
  | 'triage'
  | 'writeDraft'
  | 'reply'
  | 'saveDraft'
  | 'send'
  | 'sendNew'
> {
  return {
    makeTask: (message) => api.call('mail.makeTask', { id: message.id }),
    openTask,
    triage: () =>
      api
        .call('mail.triage', { ai: aiChoice() })
        .then(triageOutcome, errorText),
    writeDraft: (id) => api.call('mail.writeDraft', { id, ai: aiChoice() }),
    reply: (id, kind) => api.call('mail.reply', { id, kind }),
    saveDraft: (id, draft, head) =>
      api.call('mail.saveDraft', { id, draft, head }),
    send: (asked) => api.call('mail.send', asked),
    sendNew: (draft) => api.call('mail.sendNew', draft),
  };
}

/**
 * Opens the conversation message `id` is in, and marks it read in the
 * list, unless another was opened or the view hid meanwhile.
 */
function openConversation(
  id: number,
  {
    api,
    state,
    answers,
    layout,
    render,
    showFolder,
    foldersKnown,
  }: {
    api: Pick<AriadneBridge, 'call'>;
    state: MailState;
    answers: { message: LatestAnswer; list: LatestAnswer };
    layout: MailLayout;
    render(): void;
    /** Shows the folder the conversation is listed in, keeping it open. */
    showFolder(folder: MailFolder): void;
    /** Settles once the folders are known, which the reader's buttons need. */
    foldersKnown(): Promise<void>;
  },
): void {
  const asked = answers.message.ask();
  state.openId = id;
  // What the new mail holds stays for when New mail is pressed again.
  state.composing = false;
  layout.reader.show({ kind: 'loading' });
  render();
  const answer = api.call('mail.conversation', { id });
  // A folder's actions depend on what it is: Archive hides in the archive.
  const shown =
    state.folders.length > 0
      ? answer
      : answer.then(async (found) => {
          await foldersKnown();
          return found;
        });
  shown.then(
    (conversation) => {
      if (asked.stale()) return;
      // Opened by one of its messages (a link, a search hit): the list
      // knows the conversation by its own id.
      const key = conversation.id;
      state.openId = key;
      // Mark it read here too: the host's event may come before or after.
      state.marks.set(key, true, answers.list.last().order);
      state.messages = state.messages.map((m) =>
        m.id === key ? { ...m, seen: true, unread: 0 } : m,
      );
      layout.reader.show({ kind: 'conversation', conversation });
      // Opened from search or a link: the list goes to its folder.
      if (conversation.folder !== state.folder) showFolder(conversation.folder);
      render();
      if (state.moveWhenOpen) layout.reader.move();
      state.moveWhenOpen = false;
    },
    (error: unknown) => {
      if (asked.stale()) return;
      state.moveWhenOpen = false;
      layout.reader.show({ kind: 'error', text: errorText(error) });
    },
  );
}

/**
 * Starting a new mail, which shows in place of the open message, and
 * putting it away once it went out or was discarded.
 */
function composeActions({
  state,
  answers,
  render,
  layout,
}: {
  state: MailState;
  answers: { message: LatestAnswer };
  render(): void;
  layout(): MailLayout;
}): Pick<MailActions, 'compose' | 'composed'> {
  return {
    compose() {
      answers.message.drop();
      state.openId = undefined;
      // Saves a reply being typed, as closing the message always does.
      layout().reader.show({ kind: 'none' });
      state.composing = true;
      state.focusCompose = true;
      render();
    },
    composed(sentTo) {
      if (sentTo)
        layout().note.textContent = `Mail sent to ${recipientsPhrase(sentTo)}.`;
      // The user may have opened a message meanwhile: leave them there.
      if (!state.composing) return;
      const inBox = layout().compose.element.contains(document.activeElement);
      state.composing = false;
      render();
      if (inBox) layout().newMail.focus();
    },
  };
}

/**
 * What the reader and new mail read from the account: its address, the
 * people the inbox holds, and a message's body.
 */
function accountData(
  api: Pick<AriadneBridge, 'call'>,
  state: MailState,
): Pick<MailActions, 'me' | 'addresses' | 'load'> {
  const me = () => state.status?.account?.user ?? '';
  return {
    me,
    addresses: () =>
      pastAddresses(
        state.messages.flatMap((m) => m.people),
        me(),
      ),
    load: (id) => api.call('mail.get', { id }),
  };
}

/** Each kind of request the view makes; answers count while it shows. */
function mailAnswers(state: MailState) {
  const visible = () => state.visible;
  return {
    status: latestAnswer(visible),
    list: latestAnswer(visible),
    message: latestAnswer(visible),
    drafts: latestAnswer(visible),
    folders: latestAnswer(visible),
    read: latestAnswerPer<MailFolder>(visible),
  };
}

/**
 * E, Delete and U act on the focused row or the open conversation; R, A
 * and F answer a message of the open one.
 */
function listenForKeys(
  layout: MailLayout,
  act: (act: MailAct, id: number) => void,
  openId: () => number | undefined,
): void {
  listenForMailKeys(layout.columns, act, openId);
  listenForReplyKeys(
    layout.columns,
    (kind, id) => layout.reader.answer(kind, id),
    openId,
  );
}

/**
 * Loads what Ariadne keeps as the view shows, then checks the server.
 * Settles once the kept mail shows: diagnostics times the view until
 * then, not the check.
 */
function loadOnShow({
  state,
  layout,
  loadStatus,
  loadList,
  sync,
  folders,
  drafts,
  onError,
}: {
  state: MailState;
  layout: MailLayout;
  loadStatus(): Promise<void>;
  loadList(): Promise<void>;
  sync(): Promise<void>;
  folders: Pick<ReturnType<typeof folderLoads>, 'loadFolders' | 'read'>;
  drafts: Pick<ReturnType<typeof draftActions>, 'loadDrafts'>;
  onError(error: unknown): void;
}): Promise<void> {
  const loaded = Promise.all([loadStatus(), loadList(), folders.loadFolders()]);
  void drafts.loadDrafts().catch(onError);
  void loaded
    .then(() => {
      const now = state.status?.state;
      if (now === 'ready' || now === 'error')
        return Promise.all([sync(), folders.read()]);
      if (now === 'none') layout.form.focus();
      return undefined;
    })
    .catch(onError);
  return loaded.then(() => undefined).catch(() => undefined);
}

/** Saves what is typed and drops every answer on its way as the view hides. */
function hideView({
  root,
  layout,
  state,
  answers,
}: {
  root: HTMLElement;
  layout: MailLayout;
  state: MailState;
  answers: ReturnType<typeof mailAnswers>;
}): void {
  layout.reader.flush();
  layout.compose.flush();
  layout.form.cancel();
  layout.undo.hide();
  state.visible = false;
  root.hidden = true;
  // Drop answers to requests made while the view showed.
  for (const answer of Object.values(answers)) answer.drop();
}

/** The Mail view, and what the palette's mail commands do in it. */
export interface MailView extends MainAreaView<number> {
  /** Whether a conversation is open to act on. */
  canAct(): boolean;
  /** Archives, deletes or marks unread the open conversation. */
  act(act: MailAct): void;
  /** Replies to, replies to all or forwards the open conversation's newest message. */
  answer(kind: MailReplyKind): void;
  /** Starts a new mail, or goes back to the one being written. */
  compose(): void;
  /** Opens kept draft `id` in the new mail box; call once the view shows. */
  openDraft(id: string): void;
  /** Whether the account has a folder for `role`, as of the last check. */
  hasFolder(role: MailFolderRole): boolean;
  /** Shows the account's folder for `role`. */
  goTo(role: MailFolderRole): void;
}

/**
 * The Mail view: one account's inbox, a row per conversation, beside the
 * open conversation, or the form that connects an account. The list
 * follows the host's `mail.changed` events; each kind of request has its
 * own `latestAnswer`, so an older answer never lands over a newer one.
 * Shown with a message's id, it opens that message's conversation.
 */
export function createMailView(options: MailViewOptions): MailView {
  const { root, api, onError } = options;
  const state = hiddenState();
  const answers = mailAnswers(state);
  const render = () => draw(layout, state);

  const { apply, loadStatus, loadList, sync } = inboxLoads({
    api,
    state,
    answers,
    layout: () => layout,
    render,
    // New mail kept as drafts and the folders' counts change with it.
    changed: () => {
      void drafts.loadDrafts().catch(onError);
      void folders.loadFolders().catch(onError);
    },
    onError,
  });

  const folders = folderLoads({
    api,
    state,
    answers,
    layout: () => layout,
    render,
    loadList,
  });

  const open = (id: number) =>
    openConversation(id, {
      api,
      state,
      answers,
      layout,
      render,
      showFolder: (folder) =>
        void folders.open(folder, { keepOpen: true }).catch(onError),
      foldersKnown: () => folders.known(),
    });

  const parts = { state, answers, render, layout: () => layout };
  const { compose, composed } = composeActions(parts);
  const drafts = draftActions({ api, ...parts });

  const act = createMessageActs({
    api,
    state,
    listOrder: () => answers.list.last().order,
    open,
    render,
    loadList,
    layout: () => layout,
    onError,
  });

  const layout = createMailLayout(root, {
    check: () => void Promise.all([sync(), folders.read()]).catch(onError),
    ...folders.actions(onError),
    ...accountActions(api, {
      state,
      apply,
      render,
      form: () => layout.form,
      onError,
    }),
    open,
    reopen: open,
    act,
    compose,
    composed,
    ...drafts.actions,
    ...accountData(api, state),
    ...messageActions(api, options),
    ...attachmentActions(api, options),
    onError,
  });

  listenForKeys(layout, act, () => state.openId);

  api.onHostEvent(
    (event) => event.event === 'mail.changed' && apply(event.data.status),
  );

  render();
  return {
    get visible() {
      return state.visible;
    },
    canAct: () => state.visible && state.openId !== undefined,
    compose,
    act(kind) {
      if (state.openId !== undefined) act(kind, state.openId);
    },
    answer: (kind) => layout.reader.answer(kind),
    openDraft: (id) => void drafts.openDraftById(id).catch(onError),
    hasFolder: folders.has,
    goTo: (role) => folders.goTo(role, onError),
    show(id) {
      state.visible = true;
      root.hidden = false;
      render();
      layout.title.focus();
      if (id !== undefined) open(id);
      return loadOnShow({
        state,
        layout,
        loadStatus,
        loadList,
        sync,
        folders,
        drafts,
        onError,
      });
    },
    hide: () => hideView({ root, layout, state, answers }),
    async catchUp() {
      if (!state.visible) return;
      await Promise.all([loadStatus(), loadList(), drafts.loadDrafts()]);
      await folders.loadFolders();
    },
  };
}
