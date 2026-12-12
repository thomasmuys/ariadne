import {
  lastQuestion,
  type AssistantChoice,
  type ConnectionId,
  type Conversation,
  type ConversationMessage,
  type ConversationPage,
} from '@ariadne/contracts';
import { promptLibrary } from '../prompt-library.ts';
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
import { projectById, type ChatProjects } from '../state/chat-projects.ts';
import { createMoveToProject } from './move-to-project.ts';
import { hostActions } from './host-actions.ts';
import type { ShowNotice } from '../../notice.ts';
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
import { followProblemChecks } from './sign-in-problem.ts';
import { retryWaits, shownProblem } from './sign-in-problem.ts';
import { onConnectionChecks } from '../../connection-checks.ts';
import { createUndo } from './undo.ts';
import { assistantValue } from '../state/assistant-choice.ts';
import { latestAnswer, type Asked } from '../../latest-answer.ts';
import { createUsageLine } from '../../usage/usage-line.ts';
import type { OpenVersion } from '../../project-instructions/told-text.ts';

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
  /**
   * The chosen project, where new conversations start, and every project,
   * for Move to project. A conversation's replies sign in as its own
   * project's identity, or the chosen one's while it has none.
   */
  projects?: ChatProjects | undefined;
  /** Says what Move to project did, with Undo. */
  showNotice?: ShowNotice | undefined;
  /** Save to page under answers; left out, answers have none. */
  saveTo?: SaveToPageOptions | undefined;
  /** Opens a page a reply was told at that version (its Used line). */
  openVersion?: OpenVersion | undefined;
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
  /** Opens Move to project for the open conversation; false when there is none. */
  moveToProject(): boolean;
  /** Whether a saved conversation is open, to move. */
  canMove(): boolean;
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
  /** Ask without touching the current draft or including its attachments. */
  sendPrompt(text: string, ai: AssistantChoice | undefined): void;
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
   * The chosen project or the projects changed: redraws the list, and the
   * header and model picker, which name the open conversation's project.
   */
  projectsChanged(): void;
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
    took: (conversation) =>
      tookAnswer(conversation, { list, choice, openId: current.id, redraw }),
    redraw,
    reload: () => loadMessages(),
    composer: () => composer,
    changeable: () =>
      !current.isNew && connected && stored()?.status !== 'answering',
    retryWaits: (answer) => retryWaits(answer, parts.asked.project),
  });
  const stored = () => list.get(current.id);
  const parts = paneParts(options, actions, { redraw, stored });
  const { head, usage, transcript, composer, element, saveTo, asked } = parts;
  const choice = createChoice(composer);
  const found = foundMessage(transcript);

  const openId = () => (current.isNew ? undefined : current.id);
  const renderList = () => options.renderList(list.shown(), openId());

  function render(): void {
    options.onRender?.(openId());
    renderList();
    const answering = stored()?.status === 'answering';
    if (asked.changed()) composer.rename();
    endStaleEdit(composer, current);
    const editing = composer.editing;
    head.render(stored());
    transcript.render(current, { answering, editing });
    found.show();
    composer.render({
      answering,
      connected,
      replacing: replacingOf(current.messages(), editing),
      problemShown: shownProblem(current.messages(), asked.project),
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

  api.onHostEvent((event) => {
    const change = applyEvent(event, list, current);
    if (change === 'gone') startNew();
    else if (visible()) {
      if (change === 'list' || change === 'all')
        choice.learned(current.id, stored());
      showChange(change, { transcript, current, renderList, render });
    }
  });

  return {
    element,
    composer,
    get openId() {
      return openId();
    },
    select,
    startNew,
    sendPrompt: (text, ai) => void actions.send(text, ai, [], undefined),
    render,
    loadList,
    loadMessages,
    leave: () =>
      void (messageLoads.drop(), composer.closeMenu(), saveTo?.close()),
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
    openMemory: actions.openMemory,
    projectsChanged: () => void (composer.rename(), redraw()),
    ...lastAnswerOf(actions, parts.transcript.element, parts.move),
    useDefault: (ai) => {
      composer.rename();
      choice.useDefault(ai, current.id, stored());
    },
  };
}

/**
 * Takes the host's answer about `conversation`. The host also sends every
 * change as an event, which may come before or after this answer: an
 * answer only fills in what no event has.
 */
function tookAnswer(
  conversation: Conversation,
  {
    list,
    choice,
    openId,
    redraw,
  }: {
    list: ConversationList;
    choice: Pick<ReturnType<typeof createChoice>, 'asked'>;
    openId: string;
    redraw: () => void;
  },
): void {
  if (!list.get(conversation.id)) list.put(conversation);
  if (conversation.id === openId) choice.asked(conversation);
  redraw();
}

/** Redraws what a host event changed in the open conversation or the list. */
function showChange(
  change: ReturnType<typeof applyEvent>,
  pane: {
    transcript: Pick<Transcript, 'renderLive'>;
    current: OpenConversation;
    renderList: () => void;
    render: () => void;
  },
): void {
  if (change === 'live') pane.transcript.renderLive(pane.current);
  else if (change === 'list') pane.renderList();
  else if (change === 'all') pane.render();
}

/**
 * The project the open conversation's replies sign in as: its own, or the
 * chosen one while it has none. `changed` says when that is another one
 * than at its last call, so the model picker names its connections anew.
 */
function askedProject(
  projects: ChatProjects | undefined,
  stored: () => Conversation | undefined,
) {
  const project = () =>
    projectById(projects, stored()?.projectId) ?? projects?.chosen();
  let named: string | undefined;
  return {
    project,
    changed(): boolean {
      const id = project()?.id;
      if (id === named) return false;
      named = id;
      return true;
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
  move: { open(): boolean; canOpen(): boolean } | undefined,
): LastAnswer => ({
  editLast,
  retryLast,
  canChange,
  moveToProject: () => move?.open() ?? false,
  canMove: () => move?.canOpen() ?? false,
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

/** The header, the messages and the question box, in a section. */
function paneParts(
  options: ConversationPaneOptions,
  actions: ReturnType<typeof paneActions>,
  {
    redraw,
    stored,
  }: {
    redraw: () => void;
    /** The open conversation as the list has it. */
    stored: () => Conversation | undefined;
  },
) {
  const { projects } = options;
  const asked = askedProject(projects, stored);
  // A sign-in elsewhere brings Retry back, and the line under the answer
  // says so. The pane lives as long as its window, so this is never undone.
  onConnectionChecks(redraw);
  const move =
    projects &&
    createMoveToProject({ projects: () => projects.all(), move: actions.move });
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
    move,
  });
  const saveTo =
    options.saveTo &&
    createSaveToPage(options.api, {
      ...options.saveTo,
      onError: options.onError,
      closed: redraw,
    });
  const transcript = createTranscript({
    ...actions,
    project: asked.project,
    problemChecks: followProblemChecks(options.api, asked.project),
    saveTo,
    projectId: () => stored()?.projectId ?? null,
  });
  const composer = createComposer({
    ...actions,
    api: options.api,
    label: options.askLabel,
    project: asked.project,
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
  return { head, usage, transcript, composer, element, saveTo, move, asked };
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
    /** Whether Retry on an answer waits for its connection to be fixed. */
    retryWaits: (answer: ConversationMessage) => boolean;
  },
) {
  const { api, onError } = options;
  const { open, redraw } = pane;
  const answers = answerActions(api, {
    ...options,
    ...pane,
    project: () => options.projects?.chosen(),
  });
  return {
    prompts: promptLibrary(api),
    openConnection: options.openConnection,
    openVersion: options.openVersion,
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
