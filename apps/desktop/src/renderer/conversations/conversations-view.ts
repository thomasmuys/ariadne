import type { Conversation } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { createChatLayout } from './parts/layout.ts';
import type { OpenLink } from './parts/rich-text.ts';
import {
  applyEvent,
  ConversationList,
  OpenConversation,
} from './state/conversation-state.ts';

export interface ConversationsViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a page, a task or a web link from a reply. */
  open: OpenLink;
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
  onError,
}: ConversationsViewOptions): ConversationsView {
  const list = new ConversationList();
  let current = new OpenConversation(crypto.randomUUID(), true);
  let visible = false;
  let connected = false;
  /** Bumped by every fetch of a conversation's messages, and by leaving. */
  let messagesSequence = 0;

  const { heading, listPane, head, transcript, composer } = createChatLayout(
    root,
    {
      open,
      select: (id) => openOne(id),
      startNew: () => startNew(),
      send,
      stop,
      rename: (id, title) =>
        void api
          .call('conversations.rename', { id, title })
          .then(took)
          .catch(onError),
      // The host's event takes the conversation away.
      remove: (id) =>
        void api.call('conversations.delete', { id }).catch(onError),
    },
  );

  const stored = () => list.get(current.id);

  function render(): void {
    listPane.render(list.shown(), current.isNew ? undefined : current.id);
    const answering = stored()?.status === 'answering';
    head.render(stored());
    transcript.render(current, answering);
    composer.render({ answering, connected });
  }

  function startNew(): void {
    messagesSequence += 1;
    current = new OpenConversation(crypto.randomUUID(), true);
    render();
  }

  async function loadList(): Promise<void> {
    for (;;) {
      const askedAt = list.version;
      const fetched = await api.call('conversations.list');
      if (!visible) return;
      if (list.take(fetched, askedAt)) break;
      // Changes came in meanwhile: that answer may be older than they are.
    }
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

  async function send(text: string): Promise<boolean> {
    const target = current;
    const params = { id: target.id, text };
    const sent = await api
      .call('conversations.send', params)
      .catch((error: unknown) => void onError(error));
    if (!sent) return false;
    target.isNew = false;
    took(sent);
    return true;
  }

  function stop(): void {
    const params = { id: current.id };
    void api.call('conversations.stop', params).then(took).catch(onError);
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
    else if (redraw === 'live' && visible) transcript.renderLive(current);
    else if (redraw === 'all' && visible) render();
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
      else render();
      if (!wasVisible) heading.focus();
      await Promise.all([loadList(), id ? undefined : loadMessages()]);
      if (!wasVisible && current.isNew) composer.input.focus();
    },
    hide() {
      if (!visible) return;
      visible = false;
      root.hidden = true;
      // Answers on their way belong to a view nobody looks at now.
      messagesSequence += 1;
    },
    setConnected(value) {
      connected = value;
      if (visible) render();
    },
    async catchUp() {
      if (visible) await Promise.all([loadList(), loadMessages()]);
    },
  };
}
