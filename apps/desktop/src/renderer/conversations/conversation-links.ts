import type { Conversation } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { ConversationList } from './state/conversation-state.ts';

export interface ConversationLinksOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens a conversation in the Assistant view. */
  open(id: string): void;
  /** Draws conversation chips again, after titles changed. */
  redraw(): void;
}

export interface ConversationLinks {
  /** Every conversation, most recently active first, for the `[[` menu. */
  list(): Conversation[];
  /** Fetches the list, at start and after a reconnect. */
  load(): Promise<void>;
  /** What the editor's conversation chips need. */
  readonly chipOptions: {
    conversationTitle(id: string): string | undefined;
    openConversation(id: string): void;
    conversationsReady(): boolean;
  };
}

/**
 * The conversations pages link to: their titles for chips and the `[[`
 * menu, kept current from host events. The assistant keeps its own list.
 */
export function createConversationLinks({
  api,
  open,
  redraw,
}: ConversationLinksOptions): ConversationLinks {
  const conversations = new ConversationList();
  let ready = false;

  async function load(): Promise<void> {
    // A list asked for before a pushed change is older than it: ask again.
    for (;;) {
      const askedAt = conversations.version;
      const fetched = await api.call('conversations.list');
      if (conversations.take(fetched, askedAt)) break;
    }
    ready = true;
    redraw();
  }

  api.onHostEvent((event) => {
    if (event.event === 'conversations.changed') {
      const { conversation } = event.data;
      const before = conversations.get(conversation.id);
      conversations.put(conversation);
      // Status changes come often while a reply streams; only titles show.
      if (before?.title !== conversation.title) redraw();
    } else if (event.event === 'conversations.deleted') {
      conversations.remove(event.data.id);
      redraw();
    }
  });

  return {
    list: () => conversations.shown(),
    load,
    chipOptions: {
      conversationTitle: (id) => conversations.get(id)?.title,
      openConversation: open,
      conversationsReady: () => ready,
    },
  };
}
