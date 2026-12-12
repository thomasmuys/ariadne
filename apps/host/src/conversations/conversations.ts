import {
  lastQuestion,
  onIdentity,
  shownMessages,
  type AssistantChoice,
  type Conversation,
  type AttachmentInput,
  type ConversationMessage,
  type ConversationPage,
  type MemoryScope,
} from '@ariadne/contracts';
import { RpcError } from '../rpc.ts';
import type { NewChange } from './changes.ts';
import { attach, type AttachmentSources } from './attachments.ts';
import {
  askedPage,
  askingFor,
  transcript,
  type Question,
  type QuestionSources,
} from './question.ts';
import type { Reply } from './reply.ts';
import {
  ConversationStore,
  storedChoice,
  titleFrom,
  type ConversationRow,
} from './store.ts';
import { TEST_PROMPT, TEST_TIMEOUT_MS } from './connection-test.ts';
import { changeUndoer } from './undo.ts';
import {
  conversationDeps,
  type ConversationDeps,
  type ConversationOptions,
} from './deps.ts';
import type { ReplySpender } from './reply-usage.ts';
import { replyWithTools } from './workspace-reply.ts';
import type { SuggestedFact } from './memory-tool.ts';
import type { ReplyProject } from './prompt.ts';
import {
  answersAround,
  attachmentInput,
  editedQuestion,
  editedTitle,
  retried,
} from './answers.ts';

/** Something about conversations changed, for the server to tell clients. */
export type ConversationChange =
  | { kind: 'conversation'; conversation: Conversation }
  | { kind: 'deleted'; id: string }
  | { kind: 'removed'; conversationId: string; ids: number[] }
  | { kind: 'message'; conversationId: string; message: ConversationMessage }
  | { kind: 'progress'; conversationId: string; text?: string; step?: string };

/** Most replies on their way at once. */
const MAX_ANSWERING = 4;

const STOPPED_TEXT = 'Stopped.';
/** How a reply was ended, as it is now. */
const endingOf = (live: Live): Live['ending'] => live.ending;
const SHUTDOWN_TEXT =
  'Ariadne closed while this reply was on its way. Ask again.';

interface Live {
  abort: AbortController;
  ending: 'stop' | 'shutdown' | undefined;
  done: Promise<void>;
}

/**
 * Chats with the AI about the whole workspace. The host keeps every
 * conversation and answers through the user's own Claude Code, Codex,
 * Gemini CLI, Antigravity CLI or Copilot CLI on their own subscription, or
 * a local model, with the same tools; replies go on when windows close.
 */
export class Conversations {
  readonly #store: ConversationStore;
  readonly #live = new Map<string, Live>();
  /** Settings' live tests on their way. */
  readonly #tests = new Set<Live>();
  readonly #listeners = new Set<(change: ConversationChange) => void>();
  readonly #undo: (changeId: number) => Promise<{ messageId: number }>;
  readonly #deps: ConversationDeps;
  #closed = false;

  constructor(options: ConversationOptions) {
    this.#deps = conversationDeps(options);
    this.#store = new ConversationStore(this.#deps.db, this.#deps.now);
    this.#undo = changeUndoer(this.#deps, this.#store);
  }

  onChange(listener: (change: ConversationChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  list(): Conversation[] {
    return this.#store.list().map((row) => this.#conversation(row));
  }

  /** A conversation's title, or undefined once it is deleted. */
  title(id: string): string | undefined {
    return this.#store.find(id)?.title;
  }

  get(id: string): {
    conversation: Conversation;
    messages: ConversationMessage[];
  } {
    return {
      conversation: this.#conversation(this.#store.require(id)),
      messages: this.#store.messages(id),
    };
  }

  /**
   * Stores a question, starting the conversation if it is new, and answers
   * it with `ai`, or Claude Code's own default when left out. The
   * conversation remembers who answered. A question asked beside a `page`
   * sends that page along and lists it on the question. A new conversation
   * belongs to `projectId`, the project chosen as it is asked. The reply
   * signs in as the identity of the conversation's project, or of
   * `projectId` while it has none, or the default one outside a project.
   * `attachments` go along (see `attachments.ts`); one that can't be sent
   * refuses the question before anything is stored. With `replaces` (Edit),
   * the conversation's last question and its answers make way for this one.
   */
  send(
    id: string,
    text: string,
    {
      ai = { provider: 'claude' },
      page,
      projectId = null,
      attachments = [],
      replaces,
    }: {
      ai?: AssistantChoice;
      page?: ConversationPage;
      projectId?: string | null;
      attachments?: readonly AttachmentInput[];
      replaces?: number | undefined;
    } = {},
  ): Conversation {
    this.#checkCanAsk(id);
    const attached = attach(this.#sources(), attachments, ai);
    const asked = page && askedPage(this.#sources(), page);
    const store = this.#store;
    const { question, history, removed, own } = this.#deps.db.transaction(
      () => {
        const row =
          store.find(id) ?? store.create(id, titleFrom(text), projectId);
        const messages = store.messages(id);
        const edit =
          replaces === undefined
            ? undefined
            : editedQuestion(messages, replaces);
        const title =
          edit && editedTitle({ title: row.title, messages }, edit, text);
        const dropped = edit ? store.dropFrom(id, edit.id) : [];
        if (title) store.rename(id, title);
        store.choose(id, ai);
        const before = shownMessages(store.messages(id));
        const stored = store.append(id, {
          role: 'user',
          text,
          reads: asked
            ? [{ kind: 'page', id: asked.id, title: asked.title }]
            : [],
          changes: [],
          memory: [],
          attachments: attached.map((a) => a.attachment),
          error: null,
        });
        return {
          question: stored,
          history: before,
          removed: dropped,
          own: row.projectId,
        };
      },
    );
    if (removed.length > 0)
      this.#emit({ kind: 'removed', conversationId: id, ids: removed });
    this.#emit({ kind: 'message', conversationId: id, message: question });
    return this.#start(
      id,
      { question, history, page: asked, attached },
      { ai, projectId: own ?? projectId },
    );
  }

  /**
   * Asks the conversation's last question again, of `ai` or whoever gave
   * `answerId`. Its answers so far stay, hidden, and the new one shows. The
   * page it was asked beside and what it carried are read as they are now.
   */
  retry(
    answerId: number,
    {
      ai,
      projectId = null,
    }: { ai?: AssistantChoice | undefined; projectId?: string | null } = {},
  ): Conversation {
    const { conversationId: id } = this.#store.message(answerId);
    this.#checkCanAsk(id);
    const messages = this.#store.messages(id);
    const { question, answer, answers } = retried(messages, answerId);
    const row = this.#store.require(id);
    const choice = ai ??
      answer.ai ??
      storedChoice(row.ai) ?? { provider: 'claude' };
    const attached = attach(
      this.#sources(),
      question.attachments.map(attachmentInput),
      choice,
    );
    const pageRef = question.reads.find((ref) => ref.kind === 'page');
    const asked = pageRef && askedPage(this.#sources(), { id: pageRef.id });
    this.#deps.db.transaction(() => {
      this.#store.choose(id, choice);
      this.#store.showAnswer(
        answers.map((a) => a.id),
        undefined,
      );
    });
    this.#emitMessages(id, answers);
    const history = shownMessages(messages.filter((m) => m.id < question.id));
    return this.#start(
      id,
      { question, history, page: asked, attached },
      { ai: choice, projectId: row.projectId ?? projectId },
    );
  }

  /**
   * Shows answer `answerId` in place of the other answers to its question,
   * and tells clients about each.
   */
  showAnswer(answerId: number): {
    conversationId: string;
    answers: ConversationMessage[];
  } {
    const { conversationId: id } = this.#store.message(answerId);
    const messages = this.#store.messages(id);
    const { question, answers } = answersAround(messages, answerId);
    // An earlier question's answers can flip while the last one is answered:
    // that reply already has the conversation it reads.
    if (this.#live.has(id) && question.id === lastQuestion(messages)?.id)
      throw new RpcError('bad_request', 'Wait for the reply, or stop it');
    this.#store.showAnswer(
      answers.map((a) => a.id),
      answerId,
    );
    const now = this.#emitMessages(id, answers);
    return { conversationId: id, answers: now };
  }

  /** Refuses a question in conversation `id` while it can't be answered. */
  #checkCanAsk(id: string): void {
    if (this.#closed) throw new RpcError('bad_request', 'Ariadne is closing');
    if (this.#live.has(id))
      throw new RpcError('bad_request', 'Wait for the reply, or stop it');
    if (this.#live.size + this.#tests.size >= MAX_ANSWERING)
      throw new RpcError(
        'bad_request',
        'Other conversations are still answering. Try again in a moment.',
      );
  }

  /** Starts answering a question just stored or asked again. */
  #start(
    id: string,
    asking: Question,
    { ai, projectId }: { ai: AssistantChoice; projectId: string | null },
  ): Conversation {
    const row = this.#store.require(id);
    const live: Live = {
      abort: new AbortController(),
      ending: undefined,
      done: Promise.resolve(),
    };
    this.#live.set(id, live);
    const conversation = this.#announce(id);
    const endWork = this.#deps.tracker?.begin();
    const identity = this.#deps.identityOf(projectId);
    const signedIn = onIdentity(ai, identity);
    const spender = { projectId, identityId: identity.id ?? null };
    const project =
      projectId === null ? undefined : this.#store.project(projectId);
    live.done = this.#answer(row, live, asking, {
      asked: ai,
      signedIn,
      spender,
      project,
    })
      .catch((error: unknown) => {
        console.error('[host] a reply failed', error);
        this.#storeFailure(id);
      })
      .finally(() => {
        endWork?.();
        this.#live.delete(id);
        if (this.#store.find(id)) this.#announce(id);
      });
    return conversation;
  }

  /** Tells clients about `messages` of conversation `id` as they are now. */
  #emitMessages(
    id: string,
    messages: readonly ConversationMessage[],
  ): ConversationMessage[] {
    const ids = new Set(messages.map((m) => m.id));
    const now = this.#store.messages(id).filter((m) => ids.has(m.id));
    for (const message of now)
      this.#emit({ kind: 'message', conversationId: id, message });
    return now;
  }

  /** Stops a reply on its way, waiting for what it got so far to be stored. */
  async stop(id: string): Promise<Conversation> {
    const live = this.#live.get(id);
    if (live) {
      live.ending ??= 'stop';
      live.abort.abort();
      await live.done;
    }
    return this.#conversation(this.#store.require(id));
  }

  /**
   * Takes back one change a reply made, and tells clients about the reply
   * as it is now. A change already undone stays as it is.
   */
  async undo(changeId: number): Promise<{
    conversationId: string;
    message: ConversationMessage;
  }> {
    const change = await this.#undo(changeId);
    const found = this.#store.message(change.messageId);
    this.#emit({ kind: 'message', ...found });
    return found;
  }

  /**
   * Saves a fact a reply suggested to a Memory page, or dismisses it, and
   * tells clients about the reply as it is now. In a project's chat the
   * fact goes where `scope` says (or the reply suggested): the project's
   * page or the user's own. One already answered stays as it is.
   */
  answerMemory(
    messageId: number,
    index: number,
    save: boolean,
    scope?: MemoryScope,
  ): { conversationId: string; message: ConversationMessage } {
    const { db, pages, memory, projectMemory } = this.#deps;
    const { conversationId } = this.#store.message(messageId);
    const projectId = this.#store.require(conversationId).projectId;
    // Clients hear of the page's change only once both writes commit.
    pages.hold(() =>
      db.transaction(() => {
        const suggestion = this.#store.message(messageId).message.memory[index];
        // A suggestion that never asked where (made before projects kept
        // a memory, or outside one) goes to the user's own page, as it says.
        const where =
          projectId === null || !projectMemory.takes(projectId)
            ? undefined
            : (scope ?? suggestion?.scope ?? 'everywhere');
        const before = this.#store.answerMemory(
          messageId,
          index,
          save ? 'saved' : 'dismissed',
          save ? where : undefined,
        );
        if (!save || before?.status !== 'suggested') return;
        if (where === 'project' && projectId !== null)
          projectMemory.add(projectId, before.text);
        else memory.add(before.text);
      }),
    );
    const found = this.#store.message(messageId);
    this.#emit({ kind: 'message', ...found });
    return found;
  }

  rename(id: string, title: string): Conversation {
    this.#store.rename(id, title);
    return this.#announce(id);
  }

  /**
   * Moves conversation `id` into project `projectId`, or out of every
   * project with null. A reply on its way keeps the project it started
   * with; later ones sign in as the new project's identity.
   */
  move(id: string, projectId: string | null): Conversation {
    this.#store.move(id, projectId);
    return this.#announce(id);
  }

  delete(id: string): boolean {
    const live = this.#live.get(id);
    if (live) {
      live.ending ??= 'stop';
      live.abort.abort();
    }
    const deleted = this.#store.delete(id);
    if (deleted) this.#emit({ kind: 'deleted', id });
    return deleted;
  }

  /**
   * Asks `ai` one short question the way a reply does, with the same tools
   * and sign-in checks, and keeps nothing: Settings' live test of a
   * connection. Gives up after `timeoutMs`.
   */
  async test(ai: AssistantChoice, timeoutMs = TEST_TIMEOUT_MS): Promise<Reply> {
    if (this.#closed) throw new RpcError('bad_request', 'Ariadne is closing');
    if (this.#live.size + this.#tests.size >= MAX_ANSWERING)
      throw new RpcError(
        'bad_request',
        'Ariadne is answering enough at once; test again in a moment',
      );
    const live: Live = {
      abort: new AbortController(),
      ending: undefined,
      done: Promise.resolve(),
    };
    const timing = { late: false };
    const timer = setTimeout(() => {
      timing.late = true;
      live.abort.abort();
    }, timeoutMs);
    const endWork = this.#deps.tracker?.begin();
    this.#tests.add(live);
    try {
      const work = replyWithTools(this.#deps, {
        abort: live.abort,
        prompt: TEST_PROMPT,
        pictures: [],
        ai,
        spender: { conversationId: null, projectId: null, identityId: null },
        progress: () => {},
      });
      live.done = work.then(() => {});
      const result = await work;
      // Read through a call: `close` sets it while the reply runs.
      if (endingOf(live) === 'shutdown')
        return { ...result, error: SHUTDOWN_TEXT };
      return timing.late
        ? { ...result, error: 'It did not answer in time.' }
        : result;
    } finally {
      clearTimeout(timer);
      this.#tests.delete(live);
      endWork?.();
    }
  }

  /** Stops every reply for shutdown, keeping what each got so far. */
  async close(): Promise<void> {
    this.#closed = true;
    const lives = [...this.#live.values(), ...this.#tests];
    for (const live of lives) {
      live.ending ??= 'shutdown';
      live.abort.abort();
    }
    await Promise.allSettled(lives.map((live) => live.done));
  }

  async #answer(
    row: ConversationRow,
    live: Live,
    asking: Question,
    {
      asked,
      signedIn: ai,
      spender,
      project,
    }: {
      asked: AssistantChoice;
      signedIn: AssistantChoice;
      spender: Omit<ReplySpender, 'conversationId'>;
      /** The project it is asked in, which it is told about. */
      project: ReplyProject | undefined;
    },
  ): Promise<void> {
    const id = row.id;
    const changes: NewChange[] = [];
    const suggested: SuggestedFact[] = [];
    const { prompt, pictures, changed } = await askingFor(this.#sources(), {
      ...asking,
      conversationId: id,
      ai,
      signal: live.abort.signal,
      onStep: (step) =>
        this.#emit({ kind: 'progress', conversationId: id, step }),
    });
    // A file that could not be read says so on the question.
    if (changed && this.#store.find(id))
      this.#emit({
        kind: 'message',
        ...this.#store.message(asking.question.id),
      });
    const result = await replyWithTools(this.#deps, {
      abort: live.abort,
      prompt,
      pictures,
      ai,
      changes,
      suggested,
      project,
      spender: { conversationId: id, ...spender },
      progress: (update) =>
        this.#emit({ kind: 'progress', conversationId: id, ...update }),
    });
    // Deleted while it answered: nothing to keep.
    if (!this.#store.find(id)) return;
    const error =
      live.ending === 'stop'
        ? STOPPED_TEXT
        : live.ending === 'shutdown'
          ? SHUTDOWN_TEXT
          : result.error;
    const message = this.#store.append(id, {
      role: 'assistant',
      text: result.text,
      reads: result.reads,
      ...(result.tools?.length && { tools: result.tools }),
      changes,
      memory: suggested.map((fact) => ({
        ...fact,
        status: 'suggested' as const,
      })),
      error: error ?? null,
      ai: asked,
      told: result.told,
    });
    this.#emit({ kind: 'message', conversationId: id, message });
  }

  /** What questions and what they carry are read from. */
  #sources(): QuestionSources & AttachmentSources {
    const store = this.#store;
    return {
      ...this.#deps,
      conversationTitle: (id) => this.title(id),
      conversation: (id) => {
        const found = store.find(id);
        return (
          found && {
            title: found.title,
            text: transcript(shownMessages(store.messages(id))),
          }
        );
      },
    };
  }

  /** Says so in the conversation when a reply failed before it could. */
  #storeFailure(id: string): void {
    try {
      const message = this.#store.appendFailure(id);
      if (message) this.#emit({ kind: 'message', conversationId: id, message });
    } catch (error) {
      console.error('[host] could not store a failed reply', error);
    }
  }

  #conversation(row: ConversationRow): Conversation {
    return {
      ...row,
      ai: storedChoice(row.ai),
      status: this.#live.has(row.id) ? 'answering' : 'idle',
    };
  }

  #announce(id: string): Conversation {
    const conversation = this.#conversation(this.#store.require(id));
    this.#emit({ kind: 'conversation', conversation });
    return conversation;
  }

  #emit(change: ConversationChange): void {
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] a conversation listener failed', error);
      }
    }
  }
}
