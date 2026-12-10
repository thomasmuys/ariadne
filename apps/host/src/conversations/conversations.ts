import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type {
  Conversation,
  ConversationMessage,
  Page,
  Task,
} from '@ariadne/contracts';
import { tmpdir } from 'node:os';
import {
  claudeEnv,
  defaultQuery,
  type RunQuery,
} from '../claude-code/claude-code.ts';
import { findClaude, NO_CLAUDE_TEXT } from '../claude-code/claude-program.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import type { Runs } from '../runs/tracker.ts';
import { promptFor, systemPrompt } from './prompt.ts';
import { reply, type Reply } from './reply.ts';
import { ConversationStore, titleFrom, type ConversationRow } from './store.ts';
import { refOf } from './tools.ts';

/** Something about conversations changed, for the server to tell clients. */
export type ConversationChange =
  | { kind: 'conversation'; conversation: Conversation }
  | { kind: 'deleted'; id: string }
  | { kind: 'message'; conversationId: string; message: ConversationMessage }
  | { kind: 'progress'; conversationId: string; text?: string; step?: string };

/** Most replies on their way at once. */
const MAX_ANSWERING = 4;

const STOPPED_TEXT = 'Stopped.';
const SHUTDOWN_TEXT =
  'Ariadne closed while this reply was on its way. Ask again.';

interface Live {
  abort: AbortController;
  ending: 'stop' | 'shutdown' | undefined;
  done: Promise<void>;
}

/**
 * Chats with the AI about the whole workspace. The host keeps every
 * conversation and answers through the user's own Claude Code, so replies
 * use their Claude subscription and go on when windows close.
 */
export class Conversations {
  readonly #store: ConversationStore;
  readonly #live = new Map<string, Live>();
  readonly #listeners = new Set<(change: ConversationChange) => void>();
  readonly #deps: {
    pages: () => Page[];
    tasks: () => Task[];
    tools: () => McpServer;
    query: RunQuery;
    claudePath: () => Promise<string | undefined>;
    env: Record<string, string | undefined>;
    cwd: string;
    tracker: Runs | undefined;
    now: () => Date;
  };
  #closed = false;

  constructor({
    db,
    pages,
    tasks,
    tools,
    query = defaultQuery,
    claudePath = process.env['ARIADNE_CLAUDE_PATH'] || undefined,
    findClaudePath = findClaude,
    env = claudeEnv(process.env),
    cwd = tmpdir(),
    tracker,
    now = () => new Date(),
  }: {
    db: WorkspaceDb;
    /** Names the pages and tasks a reply read or created. */
    pages: () => Page[];
    tasks: () => Task[];
    /** The workspace tools agents get, made fresh for each reply. */
    tools: () => McpServer;
    query?: RunQuery;
    /** Claude Code to start, instead of looking for one. */
    claudePath?: string | undefined;
    findClaudePath?: () => Promise<string | undefined>;
    env?: Record<string, string | undefined>;
    cwd?: string;
    /** Counts replies as agent work, so an update waits for them. */
    tracker?: Runs | undefined;
    now?: () => Date;
  }) {
    this.#store = new ConversationStore(db, now);
    this.#deps = {
      pages,
      tasks,
      tools,
      query,
      // Looked for at each reply, so installing Claude Code needs no restart.
      claudePath: claudePath
        ? () => Promise.resolve(claudePath)
        : findClaudePath,
      env,
      cwd,
      tracker,
      now,
    };
  }

  onChange(listener: (change: ConversationChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  list(): Conversation[] {
    return this.#store.list().map((row) => this.#conversation(row));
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

  /** Stores a question, starting the conversation if it is new, and answers it. */
  send(id: string, text: string): Conversation {
    if (this.#closed) throw new RpcError('bad_request', 'Ariadne is closing');
    if (this.#live.has(id))
      throw new RpcError('bad_request', 'Wait for the reply, or stop it');
    if (this.#live.size >= MAX_ANSWERING)
      throw new RpcError(
        'bad_request',
        'Other conversations are still answering. Try again in a moment.',
      );
    const row = this.#store.find(id) ?? this.#store.create(id, titleFrom(text));
    const history = this.#store.messages(id);
    const question = this.#store.append(id, {
      role: 'user',
      text,
      reads: [],
      created: [],
      error: null,
    });
    const live: Live = {
      abort: new AbortController(),
      ending: undefined,
      done: Promise.resolve(),
    };
    this.#live.set(id, live);
    this.#emit({ kind: 'message', conversationId: id, message: question });
    const conversation = this.#announce(id);
    const endWork = this.#deps.tracker?.begin();
    live.done = this.#answer(row, live, promptFor(history, text))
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

  rename(id: string, title: string): Conversation {
    this.#store.rename(id, title);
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

  /** Stops every reply for shutdown, keeping what each got so far. */
  async close(): Promise<void> {
    this.#closed = true;
    const lives = [...this.#live.values()];
    for (const live of lives) {
      live.ending ??= 'shutdown';
      live.abort.abort();
    }
    await Promise.allSettled(lives.map((live) => live.done));
  }

  async #answer(
    row: ConversationRow,
    live: Live,
    prompt: string,
  ): Promise<void> {
    const id = row.id;
    const path = await this.#deps.claudePath();
    let result: Reply;
    if (!path) {
      result = { text: '', reads: [], created: [], error: NO_CLAUDE_TEXT };
    } else if (live.abort.signal.aborted) {
      result = { text: '', reads: [], created: [], error: undefined };
    } else {
      const { pages, tasks } = this.#deps;
      result = await reply({
        query: this.#deps.query,
        claudePath: path,
        env: this.#deps.env,
        cwd: this.#deps.cwd,
        server: this.#deps.tools(),
        system: systemPrompt(this.#deps.now()),
        prompt,
        abort: live.abort,
        refOf: (call, text) => refOf({ pages, tasks }, call, text),
        onText: (text) =>
          this.#emit({ kind: 'progress', conversationId: id, text }),
        onStep: (step) =>
          this.#emit({ kind: 'progress', conversationId: id, step }),
      });
    }
    // Deleted while it answered: nothing to keep.
    if (!this.#store.find(id)) return;
    const error =
      live.ending === 'stop'
        ? STOPPED_TEXT
        : live.ending === 'shutdown'
          ? SHUTDOWN_TEXT
          : (result.error ??
            (result.text ? undefined : 'Claude Code ended without an answer.'));
    const message = this.#store.append(id, {
      role: 'assistant',
      text: result.text,
      reads: result.reads,
      created: result.created,
      error: error ?? null,
    });
    this.#emit({ kind: 'message', conversationId: id, message });
  }

  /** Says so in the conversation when a reply failed before it could. */
  #storeFailure(id: string): void {
    try {
      if (!this.#store.find(id)) return;
      const message = this.#store.append(id, {
        role: 'assistant',
        text: '',
        reads: [],
        created: [],
        error: 'Something went wrong while answering. Ask again.',
      });
      this.#emit({ kind: 'message', conversationId: id, message });
    } catch (error) {
      console.error('[host] could not store a failed reply', error);
    }
  }

  #conversation(row: ConversationRow): Conversation {
    return {
      ...row,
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
