import {
  lastQuestion,
  type AssistantChoice,
  type AttachmentInput,
  type ConnectionId,
  type Conversation,
  type ConversationPage,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import type { LinkTarget } from '../state/markdown.ts';
import {
  applyEvent,
  ConversationList,
  OpenConversation,
} from '../state/conversation-state.ts';
import { answerActions, createLastAnswer } from './answer-actions.ts';
import { createComposer, type Composer } from './composer.ts';
import { replacingOf } from './edit-bar.ts';
import type { ProjectOf } from './connection-note.ts';
import {
  createConversationHead,
  type ConversationStar,
} from './conversation-head.ts';
import {
  createMemoryAnswers,
  type MemoryAnswers,
} from './memory-suggestions.ts';
import { createSaveToPage, type SaveToPageOptions } from './save-to-page.ts';
import { createTranscript, type Transcript } from './transcript.ts';
import { createUndo } from './undo.ts';
import { assistantValue } from '../state/assistant-choice.ts';
import { latestAnswer, type Asked } from '../../latest-answer.ts';
import { createUsageLine } from '../../usage/usage-line.ts';

export interface ConversationPaneOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a page, task, artifact or web link from a reply. */
  open(target: Exclude<LinkTarget, { kind: 'conversation' }>): void;
  /** Stars the open conversation into Favourites. */
  star?: ConversationStar | undefined;
  /** The page a question is about, sent along with it; none for most. */
  aboutPage?: () => Promise<ConversationPage | undefined>;
  /** What the question box says it is for. */
  askLabel: string;
  /** Shows connection `id`'s row in Settings, where its problem is fixed. */
  openConnection(id: ConnectionId): void;
  /** Opens an attached file with the computer's own app. */
  openFile?: ((file: { id: string; name: string }) => void) | undefined;
  /** Whether the pane is on screen: answers for a hidden one are dropped. */
  visible(): boolean;
  /** Draws the list of conversations beside the pane, on every change. */
  renderList(list: Conversation[], openId: string | undefined): void;
  /** Each redraw, with the saved conversation shown (none for a new one). */
  onRender?(openId: string | undefined): void;
  /** The chosen project: replies sign in as its identity. */
  project?: ProjectOf | undefined;
  /** Save to page under answers; left out, answers have none. */
  saveTo?: SaveToPageOptions | undefined;
  onError(error: unknown): void;
}

/** Edit and Retry on the open conversation's last question. */
export interface LastAnswer {
  /** Puts the last question in the box to edit; false when there is none. */
  editLast(): boolean;
  /** Asks the last question again; false when there is nothing to ask. */
  retryLast(): boolean;
  /** Whether the open conversation has a question and is not answering. */
  canChange(): boolean;
  /** Opens Save to page under the last answer shown; false when there is none. */
  saveLast(): boolean;
  /** Whether an answer on screen can be saved to a page. */
  canSave(): boolean;
}

/** One conversation on screen and the list it belongs to, kept with the host. */
export interface ConversationPane extends LastAnswer {
  readonly element: HTMLElement;
  readonly composer: Composer;
  /** The saved conversation shown; undefined for a new one not asked in yet. */
  readonly openId: string | undefined;
  /**
   * Shows conversation `id`, loading its messages, and scrolls to message
   * `messageId` once it shows, when given.
   */
  select(id: string, messageId?: number): void;
  /** Shows a new, empty conversation. */
  startNew(): void;
  render(): void;
  loadList(): Promise<void>;
  loadMessages(): Promise<void>;
  /** The pane was hidden: answers on their way are for nobody now. */
  leave(): void;
  setConnected(connected: boolean): void;
  /** Text streamed before the connection dropped is gone: load it whole. */
  catchUp(): Promise<void>;
  /** Opens the Memory page. */
  openMemory(): void;
  /**
   * Who answers in conversations that have not asked anyone yet (the
   * project's model); undefined for Claude Code's default. A conversation
   * that has keeps its own.
   */
  useDefault(choice: AssistantChoice | undefined): void;
}

/** An edit ends once its question is no longer the last one. */
function endStaleEdit(composer: Composer, open: OpenConversation): void {
  const editing = composer.editing;
  if (editing !== undefined && editing !== lastQuestion(open.messages())?.id)
    composer.questionGone();
}

/**
 * A conversation with the assistant: its title, messages and question box,
 * and the list of every conversation, following host events. The Assistant
 * view shows it beside the list, and the side panel beside a page.
 */
export function createConversationPane(
  options: ConversationPaneOptions,
): ConversationPane {
  const { api, visible, onError } = options;
  const list = new ConversationList();
  let current = new OpenConversation(crypto.randomUUID(), true);
  let connected = false;
  /** Every fetch of a conversation's messages asks anew; leaving drops it. */
  const messageLoads = latestAnswer(visible);
  const redraw = () => (visible() ? render() : undefined);
  const actions = paneActions(options, {
    open: () => current,
    select: (id) => select(id),
    took: (conversation) => took(conversation),
    redraw,
    reload: () => loadMessages(),
    composer: () => composer,
    changeable: () =>
      !current.isNew && connected && stored()?.status !== 'answering',
  });
  const parts = paneParts(options, actions, redraw);
  const { head, usage, transcript, composer, element, saveTo } = parts;
  const choice = createChoice(composer);
  const found = foundMessage(transcript);

  const stored = () => list.get(current.id);
  const openId = () => (current.isNew ? undefined : current.id);
  const renderList = () => options.renderList(list.shown(), openId());

  function render(): void {
    options.onRender?.(openId());
    renderList();
    const answering = stored()?.status === 'answering';
    endStaleEdit(composer, current);
    const editing = composer.editing;
    head.render(stored());
    transcript.render(current, { answering, editing });
    found.show();
    composer.render({
      answering,
      connected,
      replacing: replacingOf(current.messages(), editing),
    });
  }

  function startNew(): void {
    composer.cancelEdit();
    messageLoads.drop();
    current = new OpenConversation(crypto.randomUUID(), true);
    choice.show(current.id, undefined);
    redraw();
  }

  async function loadList(): Promise<void> {
    if (!(await fetchList(api, list, visible))) return;
    if (!current.isNew && !stored()) startNew();
    else choice.learned(current.id, stored());
    render();
  }

  async function loadMessages(): Promise<void> {
    if (current.isNew) return;
    const asked = messageLoads.ask();
    if (await fetchMessages(api, current, asked))
      found.after(render, current.messages());
  }

  function select(id: string, messageId?: number): void {
    found.want(messageId);
    if (id === current.id && !current.isNew) {
      // Another pane or window may have asked someone else in it meanwhile.
      choice.learned(id, stored());
      return;
    }
    composer.cancelEdit();
    current = new OpenConversation(id, false);
    choice.show(id, stored());
    render();
    void loadMessages().catch(onError);
  }

  function took(conversation: Conversation): void {
    // The host also sends every change as an event, which may come before
    // or after this answer: an answer only fills in what no event has.
    if (!list.get(conversation.id)) list.put(conversation);
    if (conversation.id === current.id) choice.asked(conversation);
    redraw();
  }

  api.onHostEvent((event) => {
    const change = applyEvent(event, list, current);
    if (change === 'gone') startNew();
    else if (!visible()) return;
    if (change === 'list' || change === 'all')
      choice.learned(current.id, stored());
    if (change === 'gone') return;
    else if (change === 'live') transcript.renderLive(current);
    else if (change === 'list') renderList();
    else if (change === 'all') render();
  });

  return {
    element,
    composer,
    get openId() {
      return openId();
    },
    select,
    startNew,
    render,
    loadList,
    loadMessages,
    leave: () => void (messageLoads.drop(), saveTo?.close()),
    setConnected(value) {
      connected = value;
      redraw();
    },
    async catchUp() {
      if (!visible()) return;
      current.live = undefined;
      usage.refresh();
      await Promise.all([loadList(), loadMessages()]);
    },
    openMemory: () => actions.openMemory(),
    ...lastAnswerOf(actions, parts.transcript.element),
    useDefault: (ai) => {
      composer.rename();
      choice.useDefault(ai, current.id, stored());
    },
  };
}

/** Save to page under the last answer the transcript shows. */
const lastSaveButton = (transcript: HTMLElement) =>
  [
    ...transcript.querySelectorAll<HTMLButtonElement>(
      '[data-focus-key^="save-"]',
    ),
  ].at(-1);

const lastAnswerOf = (
  { editLast, retryLast, canChange }: ReturnType<typeof paneActions>,
  transcript: HTMLElement,
): LastAnswer => ({
  editLast,
  retryLast,
  canChange,
  saveLast() {
    const last = lastSaveButton(transcript);
    last?.click();
    return last !== undefined;
  },
  canSave: () => lastSaveButton(transcript) !== undefined,
});

/**
 * The message a search opened the conversation at: shown (scrolled to and
 * marked) once the transcript draws it, then forgotten.
 */
function foundMessage(transcript: Pick<Transcript, 'reveal'>) {
  let wanted: number | undefined;
  const show = () => {
    if (wanted !== undefined && transcript.reveal(wanted)) wanted = undefined;
  };
  return {
    /** Looks for message `id`, at once if it is drawn (ids are unique across conversations). */
    want(id: number | undefined) {
      wanted = id;
      show();
    },
    show,
    /**
     * Draws the messages just loaded. One gone since the search is not
     * looked for again; one a held redraw left out shows at the next.
     */
    after(draw: () => void, loaded: readonly { id: number }[]) {
      draw();
      if (!loaded.some((message) => message.id === wanted)) wanted = undefined;
    },
  };
}

/**
 * Who answers, as the composer shows it: the open conversation's own
 * choice once it has asked someone, the default before. Shown only on
 * opening a conversation and on a new default, so a pick the user has not
 * sent yet stays.
 */
function createChoice(composer: Composer) {
  let fallback: AssistantChoice | undefined;
  /** The conversation whose own stored choice the composer last showed. */
  let shown: { id: string; value: string } | undefined;
  const remember = (id: string, ai: AssistantChoice | null | undefined) =>
    (shown = ai ? { id, value: assistantValue(ai) } : undefined);
  const show = (id: string, stored: Conversation | undefined) => {
    remember(id, stored?.ai);
    composer.useChoice(stored?.ai ?? fallback);
  };
  return {
    show,
    /**
     * The list says who answers in conversation `id`: shows it when that
     * changed since it was last shown (opened before the list knew, or
     * asked from another pane or window).
     */
    learned(id: string, stored: Conversation | undefined) {
      if (!stored?.ai) return;
      if (shown?.id !== id || shown.value !== assistantValue(stored.ai))
        show(id, stored);
    },
    /** The open conversation asked: the composer already shows whom. */
    asked(conversation: Conversation) {
      if (conversation.ai) remember(conversation.id, conversation.ai);
    },
    useDefault(
      ai: AssistantChoice | undefined,
      id: string,
      stored: Conversation | undefined,
    ) {
      fallback = ai;
      if (!stored?.ai) show(id, stored);
    },
  };
}

/** Saving or dismissing what a reply suggested remembering. */
function memoryAnswers(
  options: Pick<
    ConversationPaneOptions,
    'api' | 'onError' | 'open' | 'visible'
  >,
  open: () => OpenConversation,
  redraw: () => void,
): MemoryAnswers {
  return createMemoryAnswers({
    api: options.api,
    onError: options.onError,
    open,
    openPage: (id) => options.open({ kind: 'page', id }),
    visible: options.visible,
    redraw,
  });
}

/**
 * Asking, stopping a reply, renaming and deleting a conversation, and
 * opening a file a question carried.
 */
function hostActions(
  api: Pick<AriadneBridge, 'call'>,
  {
    open,
    took,
    onError,
    aboutPage,
    project,
    openFile = () => {},
  }: {
    open: () => OpenConversation;
    took: (conversation: Conversation) => void;
    onError: (error: unknown) => void;
    aboutPage?: (() => Promise<ConversationPage | undefined>) | undefined;
    project?: ProjectOf | undefined;
    openFile?: ((file: { id: string; name: string }) => void) | undefined;
  },
) {
  return {
    openFile,
    async send(
      text: string,
      ai: AssistantChoice | undefined,
      attachments: AttachmentInput[],
      replaces: number | undefined,
    ): Promise<boolean> {
      const target = open();
      const sent = await (aboutPage?.() ?? Promise.resolve(undefined))
        .then((page) =>
          api.call('conversations.send', {
            id: target.id,
            text,
            ...(ai ? { ai } : {}),
            ...(page ? { page } : {}),
            attachments,
            projectId: project?.()?.id ?? null,
            ...(replaces === undefined ? {} : { replaces }),
          }),
        )
        .catch((error: unknown) => void onError(error));
      if (!sent) return false;
      target.isNew = false;
      took(sent);
      return true;
    },
    stop: () =>
      void api
        .call('conversations.stop', { id: open().id })
        .then(took)
        .catch(onError),
    rename: (id: string, title: string) =>
      void api
        .call('conversations.rename', { id, title })
        .then(took)
        .catch(onError),
    // The host's event takes the conversation away.
    remove: (id: string) =>
      void api.call('conversations.delete', { id }).catch(onError),
  };
}

/** The header, the messages and the question box, in a section. */
function paneParts(
  options: ConversationPaneOptions,
  actions: ReturnType<typeof paneActions>,
  redraw: () => void,
) {
  const usage = createUsageLine({
    api: options.api,
    kind: 'conversation',
    className: 'chat-usage',
    detailed: false,
  });
  const head = createConversationHead({
    ...actions,
    star: options.star,
    usage,
  });
  const saveTo =
    options.saveTo &&
    createSaveToPage(options.api, {
      ...options.saveTo,
      onError: options.onError,
      closed: redraw,
    });
  const transcript = createTranscript({ ...actions, saveTo });
  const composer = createComposer({
    ...actions,
    api: options.api,
    label: options.askLabel,
    project: options.project,
    editChanged: redraw,
  });
  const element = el(
    'section',
    { className: 'chat-pane' },
    head.element,
    transcript.element,
    composer.element,
  );
  element.setAttribute('aria-label', 'Conversation');
  return { head, usage, transcript, composer, element, saveTo };
}

/**
 * Everything a pane's parts can do: open links, undo, answer memory
 * suggestions, ask, edit, retry and flip answers.
 */
function paneActions(
  options: ConversationPaneOptions,
  pane: {
    open: () => OpenConversation;
    select: (id: string) => void;
    took: (conversation: Conversation) => void;
    redraw: () => void;
    reload: () => Promise<void>;
    composer: () => Composer;
    /** Whether Edit and Retry can work on the open conversation now. */
    changeable: () => boolean;
  },
) {
  const { api, onError } = options;
  const { open, redraw } = pane;
  const answers = answerActions(api, { ...options, ...pane });
  return {
    openConnection: options.openConnection,
    open: (target: LinkTarget) =>
      target.kind === 'conversation'
        ? pane.select(target.id)
        : options.open(target),
    ...createUndo({ api, onError, open, redraw }),
    ...memoryAnswers(options, open, redraw),
    ...hostActions(api, { ...options, open, took: pane.took }),
    ...answers,
    ...createLastAnswer({ ...pane, retry: answers.retry }),
  };
}

/**
 * Loads `target`'s messages into it. A copy asked for before an answer was
 * flipped or a question edited is older than that, so it is asked for
 * again. False once `asked` went stale.
 */
async function fetchMessages(
  api: Pick<AriadneBridge, 'call'>,
  target: OpenConversation,
  asked: Asked,
): Promise<boolean> {
  for (;;) {
    const fetching = target.fetching();
    const { messages } = await api.call('conversations.get', {
      id: target.id,
    });
    if (asked.stale()) return false;
    if (target.take(messages, fetching)) return true;
  }
}

/**
 * Fetches the conversations into `list`. A list asked for before a pushed
 * change may be older than it, so it is asked for again. False once the
 * pane was left.
 */
async function fetchList(
  api: Pick<AriadneBridge, 'call'>,
  list: ConversationList,
  visible: () => boolean,
): Promise<boolean> {
  for (;;) {
    const asked = list.fetching();
    const fetched = await api.call('conversations.list');
    if (!visible()) return false;
    if (list.take(fetched, asked)) return true;
  }
}
