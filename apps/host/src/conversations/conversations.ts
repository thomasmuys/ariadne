import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  connectionHarness,
  onIdentity,
  OWN_CONNECTIONS,
  type AssistantChoice,
  type Identity,
  type Conversation,
  type ConversationMessage,
  type ConversationPage,
} from '@ariadne/contracts';
import { tmpdir } from 'node:os';
import {
  connectionEnv,
  type ConnectionFinder,
  type Env,
} from '../ai/sign-in-folder.ts';
import type { AiService } from '../ai/ai.ts';
import type { ArtifactStore } from '../artifacts/store.ts';
import type { CommentStore } from '../comments.ts';
import {
  claudeEnv,
  defaultQuery,
  type RunQuery,
} from '../claude-code/claude-code.ts';
import { findClaude, NO_CLAUDE_TEXT } from '../claude-code/claude-program.ts';
import { codexAccess, type CodexAccess } from '../codex/codex.ts';
import { acpAccess, type AcpAccess, type AcpStart } from '../acp/acp-access.ts';
import {
  ANTIGRAVITY_CLI,
  COPILOT_CLI,
  GEMINI_CLI,
  type AcpHarnessId,
} from '../acp/acp-agents.ts';
import type { WorkspaceDb } from '../db/index.ts';
import type { ToolHook } from '../mcp-hook.ts';
import type { Memory } from '../memory.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import type { Runs } from '../runs/tracker.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import type { TaskStore } from '../tasks/store.ts';
import { recordChanges, type NewChange } from './changes.ts';
import { acpReply, onAcpAgent } from './acp-reply.ts';
import { codexReply } from './codex-reply.ts';
import { addMemoryTool } from './memory-tool.ts';
import { promptFor, systemPrompt, type AskedPage } from './prompt.ts';
import { providerReply } from './provider-reply.ts';
import { reply, type Reply } from './reply.ts';
import {
  ConversationStore,
  storedChoice,
  titleFrom,
  type ConversationRow,
} from './store.ts';
import { refOf, type ToolCall } from './tools.ts';
import {
  refuseTools,
  TEST_PROMPT,
  TEST_TIMEOUT_MS,
} from './connection-test.ts';
import { undoChange } from './undo.ts';

/** Something about conversations changed, for the server to tell clients. */
export type ConversationChange =
  | { kind: 'conversation'; conversation: Conversation }
  | { kind: 'deleted'; id: string }
  | { kind: 'message'; conversationId: string; message: ConversationMessage }
  | { kind: 'progress'; conversationId: string; text?: string; step?: string };

/** Most replies on their way at once. */
const MAX_ANSWERING = 4;

const STOPPED_TEXT = 'Stopped.';
const REMOVED_CONNECTION_TEXT =
  'The connection picked for this conversation was removed in Settings › AI. Pick another one below.';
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
 * Gemini CLI, Antigravity CLI or Copilot CLI, so replies use their Claude,
 * ChatGPT, Google or GitHub Copilot subscription, or through a local model from Settings > AI. Every
 * way, replies get the same tools and go on when windows close.
 */
export class Conversations {
  readonly #store: ConversationStore;
  readonly #live = new Map<string, Live>();
  /** Settings' live tests on their way. */
  readonly #tests = new Set<Live>();
  readonly #listeners = new Set<(change: ConversationChange) => void>();
  readonly #deps: {
    db: WorkspaceDb;
    pages: PageStore;
    tasks: TaskStore;
    artifacts: ArtifactStore;
    comments: CommentStore;
    memory: Memory;
    tools: (around: ToolHook) => McpServer;
    ai: Pick<AiService, 'reply'>;
    query: RunQuery;
    claudePath: () => Promise<string | undefined>;
    env: Record<string, string | undefined>;
    codex: CodexAccess;
    acp: Record<AcpHarnessId, AcpAccess>;
    connections: ConnectionFinder;
    identityOf: (projectId: string | null) => Pick<Identity, 'connections'>;
    cwd: string;
    tracker: Runs | undefined;
    now: () => Date;
  };
  #closed = false;

  constructor({
    db,
    pages,
    tasks,
    artifacts,
    comments,
    memory,
    tools,
    ai,
    query = defaultQuery,
    claudePath = process.env['ARIADNE_CLAUDE_PATH'] || undefined,
    findClaudePath = findClaude,
    env = claudeEnv(process.env),
    codex = codexAccess(),
    acp = {},
    connections = { find: () => undefined },
    identityOf = () => ({ connections: OWN_CONNECTIONS }),
    cwd = tmpdir(),
    tracker,
    now = () => new Date(),
  }: {
    db: WorkspaceDb;
    /** Names what a reply read, and records and undoes what it changed. */
    pages: PageStore;
    tasks: TaskStore;
    artifacts: ArtifactStore;
    comments: CommentStore;
    /** Sent with every question; saves the facts replies suggest. */
    memory: Memory;
    /** The workspace tools agents get, made fresh for each reply. */
    tools: (around: ToolHook) => McpServer;
    /** Answers with a local model. */
    ai: Pick<AiService, 'reply'>;
    query?: RunQuery;
    /** Claude Code to start, instead of looking for one. */
    claudePath?: string | undefined;
    findClaudePath?: () => Promise<string | undefined>;
    env?: Record<string, string | undefined>;
    /** The user's Codex, for replies on their ChatGPT plan. */
    codex?: CodexAccess;
    /** How the ACP agents start: stand-ins in tests. */
    acp?: AcpStart;
    /** The connections the user added, each with its own sign-in folder. */
    connections?: ConnectionFinder;
    /**
     * Who Ariadne works as in a project (null: outside one), whose
     * connections replies sign in with.
     */
    identityOf?: (projectId: string | null) => Pick<Identity, 'connections'>;
    cwd?: string;
    /** Counts replies as agent work, so an update waits for them. */
    tracker?: Runs | undefined;
    now?: () => Date;
  }) {
    this.#store = new ConversationStore(db, now);
    this.#deps = {
      db,
      pages,
      tasks,
      artifacts,
      comments,
      memory,
      tools,
      ai,
      query,
      // Looked for at each reply, so installing Claude Code needs no restart.
      claudePath: claudePath
        ? () => Promise.resolve(claudePath)
        : findClaudePath,
      env,
      codex,
      acp: {
        gemini: acpAccess(GEMINI_CLI, acp),
        antigravity: acpAccess(ANTIGRAVITY_CLI, acp),
        copilot: acpAccess(COPILOT_CLI, acp),
      },
      connections,
      identityOf,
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
   * sends that page along and lists it on the question. The reply signs in
   * as the identity of `projectId`, or the default one outside a project.
   */
  send(
    id: string,
    text: string,
    {
      ai = { provider: 'claude' },
      page,
      projectId = null,
    }: {
      ai?: AssistantChoice;
      page?: ConversationPage;
      projectId?: string | null;
    } = {},
  ): Conversation {
    if (this.#closed) throw new RpcError('bad_request', 'Ariadne is closing');
    if (this.#live.has(id))
      throw new RpcError('bad_request', 'Wait for the reply, or stop it');
    if (this.#live.size + this.#tests.size >= MAX_ANSWERING)
      throw new RpcError(
        'bad_request',
        'Other conversations are still answering. Try again in a moment.',
      );
    const asked = page && this.#askedPage(page);
    const row = this.#store.find(id) ?? this.#store.create(id, titleFrom(text));
    this.#store.choose(id, ai);
    const history = this.#store.messages(id);
    const question = this.#store.append(id, {
      role: 'user',
      text,
      reads: asked ? [{ kind: 'page', id: asked.id, title: asked.title }] : [],
      changes: [],
      memory: [],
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
    const prompt = promptFor(history, text, asked);
    const signedIn = onIdentity(ai, this.#deps.identityOf(projectId));
    live.done = this.#answer(row, live, prompt, signedIn)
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

  /**
   * Takes back one change a reply made, and tells clients about the reply
   * as it is now. A change already undone stays as it is.
   */
  undo(changeId: number): {
    conversationId: string;
    message: ConversationMessage;
  } {
    const change = this.#store.change(changeId);
    if (!change.undone) {
      undoChange(this.#deps, change);
      this.#store.markUndone(changeId);
    }
    const found = this.#store.message(change.messageId);
    this.#emit({ kind: 'message', ...found });
    return found;
  }

  /**
   * Saves a fact a reply suggested to the Memory page, or dismisses it, and
   * tells clients about the reply as it is now. One already answered stays
   * as it is.
   */
  answerMemory(
    messageId: number,
    index: number,
    save: boolean,
  ): { conversationId: string; message: ConversationMessage } {
    const { db, pages, memory } = this.#deps;
    // Clients hear of the page's change only once both writes commit.
    pages.hold(() =>
      db.transaction(() => {
        const before = this.#store.answerMemory(
          messageId,
          index,
          save ? 'saved' : 'dismissed',
        );
        if (save && before?.status === 'suggested') memory.add(before.text);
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
      const work = this.#reply({
        live,
        prompt: TEST_PROMPT,
        ai,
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
    prompt: string,
    ai: AssistantChoice,
  ): Promise<void> {
    const id = row.id;
    const changes: NewChange[] = [];
    const suggested: string[] = [];
    const result = await this.#reply({
      live,
      prompt,
      ai,
      changes,
      suggested,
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
      changes,
      memory: suggested.map((text) => ({ text, status: 'suggested' as const })),
      error: error ?? null,
    });
    this.#emit({ kind: 'message', conversationId: id, message });
  }

  /**
   * One reply from Claude Code, Codex, an ACP agent or a provider, with the same tools: changes
   * they make go to `changes`, facts they suggest to `suggested`.
   */
  async #reply({
    live,
    prompt,
    ai,
    changes,
    suggested,
    progress,
  }: {
    live: Live;
    prompt: string;
    ai: AssistantChoice;
    /** Where its changes go; left out for a connection test. */
    changes?: NewChange[];
    /** Where facts it suggests go; left out for a connection test. */
    suggested?: string[];
    /** Words or a step so far, for whoever watches the reply. */
    progress: (update: { text: string } | { step: string }) => void;
  }): Promise<Reply> {
    if (live.abort.signal.aborted)
      return { text: '', reads: [], error: undefined };
    const { pages, tasks } = this.#deps;
    // A connection test keeps nothing: no memory sent, and every tool
    // refused, since nothing would show or undo what it changed.
    const testing = changes === undefined;
    const memory = testing ? undefined : this.#deps.memory.forPrompt();
    const server = this.#deps.tools(
      testing
        ? refuseTools
        : recordChanges(this.#deps, (change) => changes.push(change)),
    );
    if (suggested) addMemoryTool(server, suggested);
    const common = {
      server,
      system: systemPrompt(this.#deps.now(), memory?.text),
      memoryPageId: memory?.pageId,
      prompt,
      abort: live.abort,
      refOf: (call: ToolCall) =>
        refOf({ pages: () => pages.list(), tasks: () => tasks.list() }, call),
      onText: (text: string) => progress({ text }),
      onStep: (step: string) => progress({ step }),
    };
    if (ai.provider === 'local')
      return providerReply({ ...common, ai: this.#deps.ai, choice: ai });
    // On an added connection, the tool signs in from that connection's folder.
    const env = this.#envOf(ai);
    if (env === undefined)
      return { text: '', reads: [], error: REMOVED_CONNECTION_TEXT };
    if (ai.provider === 'codex')
      return codexReply({
        ...common,
        codex: {
          ...this.#deps.codex,
          env: { ...this.#deps.codex.env, ...env },
        },
        model: ai.model,
      });
    if (onAcpAgent(ai)) {
      const acp = this.#deps.acp[ai.provider];
      return acpReply({
        ...common,
        acp: { ...acp, env: { ...acp.env, ...env } },
      });
    }
    const claudePath = await this.#deps.claudePath();
    if (!claudePath) return { text: '', reads: [], error: NO_CLAUDE_TEXT };
    const result = await reply({
      ...common,
      query: this.#deps.query,
      claudePath,
      env: { ...this.#deps.env, ...env },
      cwd: this.#deps.cwd,
      model: ai.model,
    });
    return result.text || result.error !== undefined
      ? result
      : { ...result, error: 'Claude Code ended without an answer.' };
  }

  /**
   * What a reply on `ai`'s connection sets over its tool's environment;
   * undefined once that connection is removed, or when it is another tool's.
   */
  #envOf(ai: AssistantChoice): Env | undefined {
    if (!('connection' in ai) || ai.connection === undefined) return {};
    if (connectionHarness(ai.connection) !== ai.provider) return undefined;
    return connectionEnv(this.#deps.connections, ai.connection);
  }

  /** The page a question is about, as it reads now; none once it is gone. */
  #askedPage({ id, selection }: ConversationPage): AskedPage | undefined {
    const { pages, tasks } = this.#deps;
    const found = pages.list().find((p) => p.id === id);
    if (!found) return undefined;
    const markdown = storedMarkdown(pages.load(id), {
      pages,
      tasks,
      conversationTitle: (conversation) => this.title(conversation),
    });
    return { id, title: found.title, markdown, selection };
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
