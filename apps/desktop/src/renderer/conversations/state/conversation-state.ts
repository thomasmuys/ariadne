import {
  answerGroups,
  type Conversation,
  type ConversationMessage,
  type HostEvent,
} from '@ariadne/contracts';
import { latestAnswer, type Asked } from '../../latest-answer.ts';

/** Most recently active first, as the host lists them. */
export function sortConversations(list: Conversation[]): Conversation[] {
  return [...list].sort(
    (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) ||
      b.createdAt.localeCompare(a.createdAt),
  );
}

/**
 * The conversations the view knows: a fetched list and the changes pushed
 * since. Every pushed change drops the fetches on their way, so a list
 * fetched before it is known to be stale and fetched again rather than drawn.
 */
export class ConversationList {
  #items = new Map<string, Conversation>();
  /** Pushed changes drop every fetch on its way. */
  readonly #fetches = latestAnswer();

  /** Tags a fetch of the whole list, for `take`: a change since makes it stale. */
  fetching(): Asked {
    return this.#fetches.last();
  }

  shown(): Conversation[] {
    return sortConversations([...this.#items.values()]);
  }

  get(id: string): Conversation | undefined {
    return this.#items.get(id);
  }

  /** Takes a fetched list; false when changes came in since it was asked for. */
  take(list: Conversation[], asked: Asked): boolean {
    if (asked.stale()) return false;
    this.#items = new Map(list.map((c) => [c.id, c]));
    return true;
  }

  put(conversation: Conversation): void {
    this.#fetches.drop();
    this.#items.set(conversation.id, conversation);
  }

  remove(id: string): void {
    this.#fetches.drop();
    this.#items.delete(id);
  }
}

/** Most of a reply on its way that is shown. */
export const MAX_LIVE_CHARS = 50_000;

/** What a reply on its way has shown so far. */
export interface LiveReply {
  text: string;
  step: string | undefined;
}

/**
 * The open conversation's messages, from a fetch and from pushed events in
 * any order. Undone changes and answered suggestions are never taken back,
 * so an older copy cannot hide them. Which answer shows and which messages
 * an edit took out can change back and forth, so a fetch that was on its
 * way while either was pushed is fetched again (`pushes`).
 */
export class OpenConversation {
  readonly id: string;
  /** Not stored yet: nothing was asked in it. */
  isNew: boolean;
  live: LiveReply | undefined;
  #messages = new Map<number, ConversationMessage>();
  /** Every pushed message or removal drops the fetches on their way. */
  readonly #fetches = latestAnswer();

  constructor(id: string, isNew: boolean) {
    this.id = id;
    this.isNew = isNew;
  }

  messages(): ConversationMessage[] {
    return [...this.#messages.values()].sort((a, b) => a.id - b.id);
  }

  /** Tags a fetch of the messages, for `take`: a push since makes it stale. */
  fetching(): Asked {
    return this.#fetches.last();
  }

  /**
   * Takes fetched messages; false when changes were pushed since it was
   * asked for, and it should be fetched again.
   */
  take(messages: ConversationMessage[], asked?: Asked): boolean {
    if (asked?.stale()) return false;
    for (const message of messages) this.add(message);
    return true;
  }

  /** A message pushed by the host. */
  pushed(message: ConversationMessage): void {
    this.#fetches.drop();
    this.add(message);
  }

  /** Takes out messages an edit replaced. */
  remove(ids: readonly number[]): void {
    this.#fetches.drop();
    for (const id of ids) this.#messages.delete(id);
  }

  /**
   * Shows answer `answerId` in place of the other answers to its question,
   * before the host says so.
   */
  showAnswer(answerId: number): void {
    // A fetch on its way would put the answer shown before back.
    this.#fetches.drop();
    const group = answerGroups(this.messages()).find(({ answers }) =>
      answers.some((answer) => answer.id === answerId),
    );
    for (const answer of group?.answers ?? [])
      this.#messages.set(answer.id, {
        ...answer,
        hidden: answer.id !== answerId,
      });
  }

  add(message: ConversationMessage): void {
    const known = this.#messages.get(message.id);
    this.#messages.set(message.id, keepAnswered(known, message));
    // A new stored reply replaces what streamed in; an earlier one that
    // comes again (a change in it was undone) leaves the stream alone.
    if (message.role === 'assistant' && !known) this.live = undefined;
  }

  progress({
    text,
    step,
  }: {
    text?: string | undefined;
    step?: string | undefined;
  }): void {
    const live = (this.live ??= { text: '', step: undefined });
    // The host keeps no more than this of a reply either.
    if (text) live.text = (live.text + text).slice(0, MAX_LIVE_CHARS);
    if (step) live.step = step;
  }
}

/**
 * `next`, with every change either copy says is undone marked so, and every
 * suggestion either copy says was answered kept answered: an older answer
 * can land after a newer one, and neither ever goes back.
 */
function keepAnswered(
  known: ConversationMessage | undefined,
  next: ConversationMessage,
): ConversationMessage {
  if (!known) return next;
  const undone = new Set(
    known.changes.filter((c) => c.undone).map((c) => c.id),
  );
  return {
    ...next,
    changes: next.changes.map((change) =>
      undone.has(change.id) ? { ...change, undone: true } : change,
    ),
    memory: next.memory.map((suggestion, index) => {
      const before = known.memory[index];
      return before && suggestion.status === 'suggested' ? before : suggestion;
    }),
  };
}

/**
 * Takes a host event into the view's state. Says what to draw again: the
 * whole view, only the list, only the reply on its way, or a new
 * conversation because the open one was deleted; undefined for events about
 * other things.
 */
export function applyEvent(
  event: HostEvent,
  list: ConversationList,
  open: OpenConversation,
): 'all' | 'list' | 'live' | 'gone' | undefined {
  switch (event.event) {
    case 'conversations.changed':
      list.put(event.data.conversation);
      // The open conversation's messages stay as they are for any other.
      return event.data.conversation.id === open.id ? 'all' : 'list';
    case 'conversations.deleted':
      list.remove(event.data.id);
      return event.data.id === open.id ? 'gone' : 'list';
    case 'conversation.message':
      if (event.data.conversationId !== open.id) return undefined;
      open.pushed(event.data.message);
      return 'all';
    case 'conversation.removed':
      if (event.data.conversationId !== open.id) return undefined;
      open.remove(event.data.ids);
      return 'all';
    case 'conversation.progress':
      if (event.data.conversationId !== open.id) return undefined;
      open.progress(event.data);
      return 'live';
    default:
      return undefined;
  }
}
