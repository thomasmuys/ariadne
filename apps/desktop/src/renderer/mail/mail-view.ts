import type {
  AiChoice,
  Page,
  MailConversationSummary,
  MailReplyKind,
  MailStatus,
  MailTriageResult,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import { pastAddresses } from './address-book.ts';
import { recipientsPhrase } from './recipient-fields.ts';
import { clipTargets } from '../browser/clip-targets.ts';
import type { AttachmentActions } from './attachments.ts';
import type { MainAreaView } from '../main-view.ts';
import {
  createMailLayout,
  type MailActions,
  type MailLayout,
} from './layout.ts';
import {
  createMessageActs,
  listenForMailKeys,
  type MailAct,
} from './message-moves.ts';
import { listenForReplyKeys } from './reply-keys.ts';
import { mailScreen, statusProblem, statusWord } from './status-line.ts';
import { ReadMarks } from './read-marks.ts';
import { latestAnswer, type LatestAnswer } from '../latest-answer.ts';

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
interface MailState {
  visible: boolean;
  status: MailStatus | undefined;
  /** The inbox's conversations. */
  messages: MailConversationSummary[];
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
  const open = messages.find((message) => message.id === state.openId);
  if (open) layout.reader.grew(open.id, open.count);
  layout.empty.show(screen === 'inbox' && messages.length === 0);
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
 * Opening, saving and adding attachments to a page. Pages made here wait
 * in `made` until the sidebar's list has them.
 */
function attachmentActions(
  api: MailViewOptions['api'],
  options: Pick<
    MailViewOptions,
    'pages' | 'project' | 'onPageCreated' | 'openPage'
  >,
): AttachmentActions {
  let made: Page[] = [];
  return {
    openAttachment: (attachment) => api.openMailAttachment(attachment),
    saveAttachment: (attachment) => api.saveMailAttachment(attachment),
    pageTargets(query) {
      const pages = options.pages();
      made = made.filter((page) => !pages.some((each) => each.id === page.id));
      return clipTargets([...pages, ...made], query, []);
    },
    async attachToPage({ id, index }, target) {
      let pageId: string;
      if (target.kind === 'page') pageId = target.id;
      else {
        const page = await api.call('pages.create', {
          title: target.title,
          projectId: options.project() ?? null,
        });
        made.push(page);
        options.onPageCreated();
        pageId = page.id;
      }
      try {
        await api.call('mail.attachToPage', { id, index, pageId });
      } catch (error) {
        // The page stays: say so, so it isn't a surprise in the sidebar.
        if (target.kind === 'page') throw error;
        throw new Error(
          `Made “${target.title}”, but the file could not be added: ${errorText(error)}`,
          { cause: error },
        );
      }
      return pageId;
    },
    openPage: (id) => options.openPage(id),
  };
}

/**
 * Connecting and forgetting the account, which main does for the view, and
 * showing the connect form again over a failing account.
 */
function accountActions(
  api: MailViewOptions['api'],
  {
    state,
    apply,
    render,
    form,
    onError,
  }: {
    state: MailState;
    apply(next: MailStatus): void;
    render(): void;
    form(): MailLayout['form'];
    onError(error: unknown): void;
  },
): Pick<
  MailActions,
  | 'connect'
  | 'signInWithMicrosoft'
  | 'cancelMicrosoft'
  | 'disconnect'
  | 'reconnect'
> {
  const connected = (next: MailStatus) => {
    state.reconnecting = false;
    apply(next);
  };
  return {
    connect: async (login) => connected(await api.connectMail(login)),
    signInWithMicrosoft: async () => connected(await api.signInWithMicrosoft()),
    cancelMicrosoft: () => api.cancelMicrosoftSignIn(),
    disconnect: () =>
      void api.disconnectMail().then((next) => {
        state.messages = [];
        apply(next);
      }, onError),
    reconnect: (shown) => {
      if (!shown) form().cancel();
      state.reconnecting = shown;
      render();
    },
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
  }: {
    api: Pick<AriadneBridge, 'call'>;
    state: MailState;
    answers: { message: LatestAnswer; list: LatestAnswer };
    layout: MailLayout;
    render(): void;
  },
): void {
  const asked = answers.message.ask();
  state.openId = id;
  // What the new mail holds stays for when New mail is pressed again.
  state.composing = false;
  layout.reader.show({ kind: 'loading' });
  render();
  api.call('mail.conversation', { id }).then(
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
      render();
    },
    (error: unknown) => {
      if (asked.stale()) return;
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
  const { leaving } = state;
  const render = () => draw(layout, state);

  function apply(next: MailStatus): void {
    answers.status.drop();
    if (!state.visible) return;
    state.status = next;
    render();
    void loadList().catch(onError);
  }

  async function loadStatus(): Promise<void> {
    const asked = answers.status.ask();
    const next = await api.call('mail.status');
    if (asked.stale()) return;
    state.status = next;
    render();
  }

  async function loadList(): Promise<void> {
    const asked = answers.list.ask();
    const next = await api.call('mail.list');
    if (asked.stale()) return;
    const listed = next.filter((m) => !leaving.has(m.id));
    state.messages = state.marks.apply(listed, asked.order);
    if (!next.some((message) => message.id === state.openId)) {
      state.openId = undefined;
      layout.reader.show({ kind: 'none' });
    }
    render();
  }

  /** Checks for new mail; an answer older than another status is dropped. */
  async function sync(): Promise<void> {
    const asked = answers.status.ask();
    const next = await api.call('mail.sync');
    if (!asked.stale()) apply(next);
  }

  const open = (id: number) =>
    openConversation(id, { api, state, answers, layout, render });

  const { compose, composed } = composeActions({
    state,
    answers,
    render,
    layout: () => layout,
  });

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
    check: () => void sync().catch(onError),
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
    ...accountData(api, state),
    ...messageActions(api, options),
    ...attachmentActions(api, options),
    onError,
  });

  listenForKeys(layout, act, () => state.openId);

  api.onHostEvent((event) => {
    if (event.event === 'mail.changed') apply(event.data.status);
  });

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
    show(id) {
      state.visible = true;
      root.hidden = false;
      render();
      layout.title.focus();
      if (id !== undefined) open(id);
      const loaded = Promise.all([loadStatus(), loadList()]);
      void loaded
        .then(() => {
          const now = state.status?.state;
          if (now === 'ready' || now === 'error') return sync();
          if (now === 'none') layout.form.focus();
          return undefined;
        })
        .catch(onError);
      // Diagnostics times the view until the stored mail shows, not the sync.
      return loaded.then(() => undefined).catch(() => undefined);
    },
    hide() {
      layout.reader.flush();
      layout.form.cancel();
      layout.undo.hide();
      state.visible = false;
      root.hidden = true;
      // Drop answers to requests made while the view showed.
      for (const answer of Object.values(answers)) answer.drop();
    },
    async catchUp() {
      if (state.visible) await Promise.all([loadStatus(), loadList()]);
    },
  };
}
