import type { Conversation } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { ConversationStar } from './parts/conversation-head.ts';
import { createChatLayout, type ChatActions } from './parts/layout.ts';
import { createMemoryAnswers } from './parts/memory-suggestions.ts';
import { createUndo } from './parts/undo.ts';
import type { LinkTarget } from './state/markdown.ts';
import {
  applyEvent,
  ConversationList,
  OpenConversation,
} from './state/conversation-state.ts';

export interface ConversationsViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a page, a task or a web link from a reply. */
  open(target: Exclude<LinkTarget, { kind: 'conversation' }>): void;
  /** Stars the open conversation into Favourites. */
  star?: ConversationStar;
  /** Lists every artifact replies made. */
  openArtifacts(): void;
  /**
   * The saved conversation the view shows, each time that changes while
   * it is visible: undefined for a new one not asked in yet.
   */
  onShown?(id: string | undefined): void;
  onError(error: unknown): void;
}

export interface ConversationsView {
  readonly visible: boolean;
  /** Shows the view on conversation `id`, or the last one open. */
  show(id?: string): Promise<void>;
  hide(): void;
  setConnected(connected: boolean): void;
  /** Loads again what changed while the host was away. */
  catchUp(): Promise<void>;
  /** Picks the Claude model to ask with; undefined for Claude Code's default. */
  useModel(model: string | undefined): void;
}

/**
 * The Chat view: saved conversations with the AI about the whole
 * workspace. The host answers and keeps them; this view only asks, and
 * follows replies through host events.
 */
export function createConversationsView({
  root,
  api,
  open,
  onShown = () => {},
  onError,
  // The star and Artifacts go to the layout as they are.
  ...layoutParts
}: ConversationsViewOptions): ConversationsView {
  const list = new ConversationList();
  let current = new OpenConversation(crypto.randomUUID(), true);
  let visible = false;
  let connected = false;
  const shown = reporter(onShown);
  /** Bumped by every fetch of a conversation's messages, and by leaving. */
  let messagesSequence = 0;
  const redraw = () => {
    if (visible) render();
  };
  const undo = createUndo({ api, onError, open: () => current, redraw });
  const memory = createMemoryAnswers({
    api,
    onError,
    open: () => current,
    openPage: (id) => open({ kind: 'page', id }),
    visible: () => visible,
    redraw,
  });

  const { heading, listPane, head, transcript, composer } = createChatLayout(
    root,
    {
      open: (target) =>
        target.kind === 'conversation' ? openOne(target.id) : open(target),
      select: (id) => openOne(id),
      startNew: () => startNew(),
      ...layoutParts,
      ...hostActions(api, { open: () => current, took, onError }),
      ...undo,
      ...memory,
    },
  );

  const stored = () => list.get(current.id);

  const renderList = () =>
    listPane.render(list.shown(), current.isNew ? undefined : current.id);

  function render(): void {
    if (visible) shown.report(current.isNew ? undefined : current.id);
    renderList();
    const answering = stored()?.status === 'answering';
    head.render(stored());
    transcript.render(current, answering);
    composer.render({ answering, connected });
  }

  function startNew(): void {
    messagesSequence += 1;
    current = new OpenConversation(crypto.randomUUID(), true);
    if (visible) render();
  }

  async function loadList(): Promise<void> {
    if (!(await fetchList(api, list, () => visible))) return;
    if (!current.isNew && !stored()) startNew();
    render();
  }

  async function loadMessages(): Promise<void> {
    if (current.isNew) return;
    const sequence = ++messagesSequence;
    const target = current;
    const { messages } = await api.call('conversations.get', { id: target.id });
    if (sequence !== messagesSequence || !visible) return;
    target.take(messages);
    render();
  }

  function openOne(id: string): void {
    if (id === current.id && !current.isNew) return;
    current = new OpenConversation(id, false);
    render();
    void loadMessages().catch(onError);
  }

  function took(conversation: Conversation): void {
    // The host also sends every change as an event, which may come before
    // or after this answer: an answer only fills in what no event has.
    if (!list.get(conversation.id)) list.put(conversation);
    if (visible) render();
  }

  api.onHostEvent((event) => {
    const redraw = applyEvent(event, list, current);
    if (redraw === 'gone') startNew();
    else if (!visible) return;
    else if (redraw === 'live') transcript.renderLive(current);
    else if (redraw === 'list') renderList();
    else if (redraw === 'all') render();
  });

  return {
    get visible() {
      return visible;
    },
    async show(id) {
      const wasVisible = visible;
      visible = true;
      root.hidden = false;
      if (id) openOne(id);
      render();
      if (!wasVisible) heading.focus();
      await Promise.all([loadList(), id ? undefined : loadMessages()]);
      if (!wasVisible && current.isNew) composer.input.focus();
    },
    hide() {
      // Answers on their way belong to a view nobody looks at now.
      if (visible) messagesSequence += 1;
      visible = false;
      shown.report(undefined, { quiet: true });
      root.hidden = true;
    },
    setConnected(value) {
      connected = value;
      if (visible) render();
    },
    useModel: (model) => composer.useModel(model),
    async catchUp() {
      if (!visible) return;
      // Text streamed before the connection dropped is gone; show it whole
      // once the stored reply comes.
      current.live = undefined;
      await Promise.all([loadList(), loadMessages()]);
    },
  };
}

/** Tells `onShown` about each change of the conversation shown, once. */
function reporter(onShown: (id: string | undefined) => void) {
  let reported: string | undefined;
  return {
    report(id: string | undefined, { quiet = false } = {}) {
      if (id === reported) return;
      reported = id;
      if (!quiet) onShown(id);
    },
  };
}

/** Asking, stopping a reply, and renaming and deleting a conversation. */
function hostActions(
  api: Pick<AriadneBridge, 'call'>,
  {
    open,
    took,
    onError,
  }: {
    open: () => OpenConversation;
    took: (conversation: Conversation) => void;
    onError: (error: unknown) => void;
  },
): Pick<ChatActions, 'send' | 'stop' | 'rename' | 'remove'> {
  return {
    async send(text, model) {
      const target = open();
      const sent = await api
        .call('conversations.send', {
          id: target.id,
          text,
          ...(model ? { model } : {}),
        })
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
    rename: (id, title) =>
      void api
        .call('conversations.rename', { id, title })
        .then(took)
        .catch(onError),
    // The host's event takes the conversation away.
    remove: (id) =>
      void api.call('conversations.delete', { id }).catch(onError),
  };
}

/**
 * Fetches the conversations into `list`. A list asked for before a pushed
 * change may be older than it, so it is asked for again. False once the
 * view was left.
 */
async function fetchList(
  api: Pick<AriadneBridge, 'call'>,
  list: ConversationList,
  visible: () => boolean,
): Promise<boolean> {
  for (;;) {
    const askedAt = list.version;
    const fetched = await api.call('conversations.list');
    if (!visible()) return false;
    if (list.take(fetched, askedAt)) return true;
  }
}
