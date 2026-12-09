import type {
  Options,
  PermissionMode,
  PermissionResult,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import {
  MAX_RUN_EVENTS_PAGE,
  type AgentRun,
  type RunEvent,
  type RunFile,
  type RunPermissionMode,
  type RunPermissionRequest,
  type RunStatus,
} from '@ariadne/contracts';
import { and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';
import type { WorkspaceDb } from './db/index.ts';
import { agentRunEvents, agentRunFiles, agentRuns } from './db/schema.ts';
import {
  folderExists,
  isInside,
  normalizeFolder,
  type ProjectStore,
} from './projects.ts';
import { findClaude, NO_CLAUDE_TEXT } from './claude-program.ts';
import { RpcError } from './rpc.ts';
import type { Runs } from './runs.ts';
import type { TaskStore } from './tasks.ts';

/** A request about runs that cannot be done, such as a missing run. */
export class RunError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

/** Starts Claude Code. The real one is the Agent SDK's `query`; tests fake it. */
export type RunQuery = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => AsyncIterable<SDKMessage>;

/** Something about runs changed, for the server to tell clients. */
export type RunChange =
  | { kind: 'run'; run: AgentRun }
  | { kind: 'events'; runId: string; events: RunEvent[]; files: RunFile[] };

export interface StartRun {
  projectId: string;
  folder?: string | undefined;
  taskId?: string | undefined;
  prompt: string;
  model?: string | undefined;
  permissionMode: RunPermissionMode;
}

/** Longest text kept from one message Claude wrote. */
const MAX_TEXT_CHARS = 50_000;
/** Longest tool input or result kept. Runs read whole files; keep a glimpse. */
const MAX_TOOL_CHARS = 4_000;
/** Longest error shown. */
const MAX_ERROR_CHARS = 1_000;
/** How long shutdown waits for runs to stop before marking them itself. */
const SHUTDOWN_WAIT_MS = 3_000;
/** How long `stop` waits for Claude Code to exit before it answers. */
const STOP_WAIT_MS = 5_000;

/** Waits for `promise`, but no longer than `ms`. */
async function within(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    promise.then(
      () => {},
      () => {},
    ),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Environment variables Claude Code never gets from Ariadne. Each would bill
 * an API account or a cloud instead of the user's Claude subscription. The
 * rest are Ariadne's own and mean nothing to Claude Code.
 */
const BLOCKED_ENV = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'ELECTRON_RUN_AS_NODE',
];

/**
 * The environment Claude Code starts with: the host's own, without API keys
 * or cloud settings, so it signs in the way `claude auth login` set up.
 */
export function claudeEnv(
  source: NodeJS.ProcessEnv,
  version = 'dev',
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(source)) {
    if (BLOCKED_ENV.includes(key.toUpperCase())) continue;
    if (key.toUpperCase().startsWith('ARIADNE_')) continue;
    env[key] = value;
  }
  env['CLAUDE_AGENT_SDK_CLIENT_APP'] = `ariadne/${version}`;
  return env;
}

/**
 * Sign-ins that use the user's Claude subscription: `none` is what Claude
 * Code reports for a claude.ai login, `oauth` what older versions reported.
 */
const SUBSCRIPTION_SOURCES = new Set<string>(['none', 'oauth']);

const SDK_MODES: Record<RunPermissionMode, PermissionMode> = {
  ask: 'default',
  acceptEdits: 'acceptEdits',
  plan: 'plan',
};

/** Tools that change a file, and the input field that names it. */
const FILE_TOOLS: Record<string, { field: string; change: RunFile['change'] }> =
  {
    Write: { field: 'file_path', change: 'written' },
    Edit: { field: 'file_path', change: 'edited' },
    MultiEdit: { field: 'file_path', change: 'edited' },
    NotebookEdit: { field: 'notebook_path', change: 'edited' },
  };

/** Words for the user about errors Claude Code reports on its messages. */
const ERROR_TEXT: Record<string, string> = {
  authentication_failed:
    'Claude Code is not signed in. Run `claude auth login` in a terminal, then reply to try again.',
  oauth_org_not_allowed:
    'This Claude account cannot use Claude Code. Sign in with another one (`claude auth login`), then reply to try again.',
  billing_error:
    'Your Claude plan does not cover this. Check your subscription, then reply to try again.',
  rate_limit:
    'Claude usage limit reached. Reply later to continue where it stopped.',
  overloaded: 'Claude is overloaded right now. Reply to try again.',
  model_not_found: 'Claude Code does not know this model.',
};

function cap(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function json(value: unknown, max: number): string {
  try {
    return cap(JSON.stringify(value) ?? '', max);
  } catch {
    return '';
  }
}

/** The first line of a prompt, as a run's title. */
export function runTitle(prompt: string): string {
  const line = prompt.split(/\r?\n|\r|\u2028|\u2029/).find((l) => l.trim());
  return cap((line ?? prompt).trim(), 120);
}

/** The text of a tool result's content, which is a string or blocks. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content as { type?: unknown; text?: unknown }[]) {
    if (block?.type === 'text' && typeof block.text === 'string')
      parts.push(block.text);
    else if (block?.type === 'image') parts.push('[image]');
    if (parts.join('\n').length > MAX_TOOL_CHARS) break;
  }
  return parts.join('\n');
}

/**
 * The messages a run sends Claude Code. It stays open while Claude works, so
 * a reply joins the same session; it ends once every message was answered,
 * which lets Claude Code exit instead of waiting for more.
 */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  #items: SDKUserMessage[] = [];
  #waiter: ((result: IteratorResult<SDKUserMessage>) => void) | undefined;
  #ended = false;

  get ended(): boolean {
    return this.#ended;
  }

  /** False once ended: the message was not sent. */
  push(message: SDKUserMessage): boolean {
    if (this.#ended) return false;
    const waiter = this.#waiter;
    this.#waiter = undefined;
    if (waiter) waiter({ value: message, done: false });
    else this.#items.push(message);
    return true;
  }

  end(): void {
    this.#ended = true;
    const waiter = this.#waiter;
    this.#waiter = undefined;
    waiter?.({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.#items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.#ended)
          return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.#waiter = resolve;
        });
      },
      return: () => {
        this.end();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}

interface PendingRequest {
  request: RunPermissionRequest;
  resolve: (result: PermissionResult) => void;
}

/** A run whose Claude Code process is working now. */
interface Live {
  input: InputQueue;
  abort: AbortController;
  pending: Map<string, PendingRequest>;
  /** User messages sent that no turn has answered yet. */
  unanswered: Set<string>;
  /** Set when the run is being ended on purpose. */
  ending: 'stop' | 'shutdown' | undefined;
  /** The run's cost before this process started. */
  costBefore: number;
  /** The last turn's end, if any turn ended. */
  lastResult: { isError: boolean; text: string } | undefined;
  /** An error Claude Code reported on a message, in words for the user. */
  error: string | undefined;
  done: Promise<void>;
}

type RunRow = typeof agentRuns.$inferSelect;

/**
 * Claude Code runs in project folders. The host owns them: they keep going
 * when windows close, count as agent work so an update waits for them, and
 * are stored with every message so they can be read back. A run that was
 * working when the host stopped becomes `interrupted`; a reply resumes its
 * Claude Code session.
 */
export class AgentRuns {
  readonly #db: WorkspaceDb;
  readonly #projects: ProjectStore;
  readonly #tasks: TaskStore;
  readonly #tracker: Runs | undefined;
  readonly #query: RunQuery;
  readonly #claudePath: () => Promise<string | undefined>;
  readonly #env: Record<string, string | undefined>;
  readonly #now: () => Date;
  readonly #live = new Map<string, Live>();
  readonly #listeners = new Set<(change: RunChange) => void>();
  #closed = false;

  constructor({
    db,
    projects,
    tasks,
    tracker,
    query = defaultQuery,
    claudePath = process.env['ARIADNE_CLAUDE_PATH'] || undefined,
    findClaudePath = findClaude,
    env = claudeEnv(process.env),
    now = () => new Date(),
  }: {
    db: WorkspaceDb;
    projects: ProjectStore;
    tasks: TaskStore;
    /** Counts runs as agent work, so an update waits for them. */
    tracker?: Runs | undefined;
    query?: RunQuery;
    /** Claude Code to start, instead of looking for one. */
    claudePath?: string | undefined;
    /** Looks for an installed Claude Code before each start. */
    findClaudePath?: () => Promise<string | undefined>;
    env?: Record<string, string | undefined>;
    now?: () => Date;
  }) {
    this.#db = db;
    this.#projects = projects;
    this.#tasks = tasks;
    this.#tracker = tracker;
    this.#query = query;
    // Looked for at each start, so installing Claude Code needs no restart.
    this.#claudePath = claudePath
      ? () => Promise.resolve(claudePath)
      : findClaudePath;
    this.#env = env;
    this.#now = now;
    this.#recover();
  }

  onChange(listener: (change: RunChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Runs, newest first, of one project or task when given. */
  list(
    filter: {
      projectId?: string | undefined;
      taskId?: string | undefined;
    } = {},
  ): AgentRun[] {
    const conditions = [
      filter.projectId === undefined
        ? undefined
        : eq(agentRuns.projectId, filter.projectId),
      filter.taskId === undefined
        ? undefined
        : eq(agentRuns.taskId, filter.taskId),
    ].filter((condition) => condition !== undefined);
    return this.#db
      .select()
      .from(agentRuns)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
      .all()
      .map((row) => this.#toRun(row));
  }

  get(id: string): AgentRun {
    return this.#toRun(this.#require(id));
  }

  /** A run's events after `after`, a page at a time, and its files. */
  read(
    id: string,
    after = 0,
  ): { run: AgentRun; events: RunEvent[]; more: boolean; files: RunFile[] } {
    const run = this.get(id);
    const rows = this.#db
      .select()
      .from(agentRunEvents)
      .where(and(eq(agentRunEvents.runId, id), gt(agentRunEvents.id, after)))
      .orderBy(asc(agentRunEvents.id))
      .limit(MAX_RUN_EVENTS_PAGE + 1)
      .all();
    const more = rows.length > MAX_RUN_EVENTS_PAGE;
    const files = this.#db
      .select()
      .from(agentRunFiles)
      .where(eq(agentRunFiles.runId, id))
      .orderBy(asc(agentRunFiles.path))
      .all()
      .map(({ path, change, at }) => ({ path, change, at }));
    return {
      run,
      events: rows.slice(0, MAX_RUN_EVENTS_PAGE).map(toEvent),
      more,
      files,
    };
  }

  /** Starts Claude Code in one of the project's folders. */
  async start(params: StartRun): Promise<AgentRun> {
    if (this.#closed) throw new RunError('The host is shutting down');
    const folder = await this.#folderFor(params.projectId, params.folder);
    if (this.#closed) throw new RunError('The host is shutting down');
    if (params.taskId !== undefined) {
      // A run belongs with its task: the task's list and its project's home.
      const task = this.#tasks.get(params.taskId);
      if (task.projectId !== null && task.projectId !== params.projectId)
        throw new RunError('The task is in another project');
    }
    const now = this.#now().toISOString();
    const id = randomUUID();
    this.#db
      .insert(agentRuns)
      .values({
        id,
        projectId: params.projectId,
        taskId: params.taskId ?? null,
        folder,
        title: runTitle(params.prompt),
        model: params.model ?? null,
        permissionMode: params.permissionMode,
        status: 'running',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    this.#append(id, [{ kind: 'user', text: params.prompt }]);
    this.#launch(this.#require(id), params.prompt);
    return this.#announce(id);
  }

  /**
   * Sends a reply. A working run gets it as its next message, and pending
   * permission requests are declined so Claude reads it; any other run
   * resumes its session with it.
   */
  async reply(id: string, text: string): Promise<AgentRun> {
    if (this.#closed) throw new RunError('The host is shutting down');
    this.#require(id);
    for (;;) {
      const live = this.#live.get(id);
      if (!live) break;
      if (!live.input.ended && live.ending === undefined) {
        for (const pending of live.pending.values())
          this.#settle(id, live, pending, {
            behavior: 'deny',
            message: 'The user replied instead. Read their message.',
          });
        this.#append(id, [{ kind: 'user', text }]);
        live.input.push(this.#userMessage(live, text));
        return this.get(id);
      }
      // Claude Code is finishing its last turn: resume once it has exited.
      await live.done;
    }
    if (this.#closed) throw new RunError('The host is shutting down');
    await this.#checkFolder(this.#require(id));
    if (this.#closed) throw new RunError('The host is shutting down');
    if (this.#live.has(id)) return this.reply(id, text); // Another reply won.
    const row = this.#require(id);
    this.#update(id, { status: 'running', error: null, endedAt: null });
    this.#append(id, [{ kind: 'user', text }]);
    this.#launch(this.#require(id), text, row.sessionId ?? undefined);
    return this.#announce(id);
  }

  /** Stops a working run; does nothing to one that is not working. */
  async stop(id: string): Promise<AgentRun> {
    this.#require(id);
    const live = this.#live.get(id);
    if (live && live.ending === undefined) {
      this.#end(id, live, 'stop');
      await within(live.done, STOP_WAIT_MS);
    }
    return this.get(id);
  }

  /** Answers a permission request. False when it was no longer waiting. */
  answer(
    id: string,
    requestId: string,
    allow: boolean,
    message?: string,
  ): boolean {
    this.#require(id);
    const live = this.#live.get(id);
    const pending = live?.pending.get(requestId);
    if (!live || !pending) return false;
    this.#settle(
      id,
      live,
      pending,
      allow
        ? { behavior: 'allow' }
        : {
            behavior: 'deny',
            message: message?.trim() || 'The user said no.',
          },
    );
    return true;
  }

  /**
   * Ends every working run for shutdown: each becomes `interrupted`, and a
   * reply later resumes it. Waits a little for Claude Code to exit.
   */
  async close(): Promise<void> {
    this.#closed = true;
    const lives = [...this.#live.entries()];
    for (const [id, live] of lives)
      if (live.ending === undefined) this.#end(id, live, 'shutdown');
    await within(
      Promise.allSettled(lives.map(([, live]) => live.done)),
      SHUTDOWN_WAIT_MS,
    );
    // Any that did not exit in time are cut off all the same.
    this.#recover();
  }

  /** Runs left working by a host that stopped are cut off: mark them. */
  #recover(): void {
    const stale = this.#db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(inArray(agentRuns.status, ['running', 'waiting']))
      .all()
      .filter(({ id }) => !this.#live.has(id) || this.#closed);
    for (const { id } of stale) {
      const now = this.#now().toISOString();
      this.#db
        .update(agentRuns)
        .set({ status: 'interrupted', updatedAt: now, endedAt: now })
        .where(eq(agentRuns.id, id))
        .run();
      this.#live.delete(id);
      this.#append(id, [
        {
          kind: 'note',
          text: 'Ariadne stopped while this run was working. Reply to resume it.',
        },
      ]);
      this.#announce(id);
    }
  }

  /** A run resumes only where it may still work: a linked folder that is there. */
  async #checkFolder(row: RunRow): Promise<void> {
    if (row.projectId !== null) {
      const linked = this.#projects
        .get(row.projectId)
        .folders.map((folder) => folder.path);
      if (!linked.some((folder) => isInside(row.folder, folder)))
        throw new RunError('That folder is no longer linked to the project');
    }
    if (!(await folderExists(row.folder)))
      throw new RunError(`The folder ${row.folder} is not there`);
  }

  async #folderFor(projectId: string, asked?: string): Promise<string> {
    const project = this.#projects.get(projectId);
    const folders = project.folders.map((folder) => folder.path);
    let folder: string;
    if (asked !== undefined) {
      folder = normalizeFolder(asked);
      if (!folders.some((linked) => isInside(folder, linked)))
        throw new RunError('That folder is not linked to this project');
    } else if (folders.length === 1) {
      folder = folders[0]!;
    } else if (folders.length === 0) {
      throw new RunError('Link a folder to this project first');
    } else {
      throw new RunError("Pick one of the project's folders");
    }
    if (!(await folderExists(folder)))
      throw new RunError(`The folder ${folder} is not there`);
    return folder;
  }

  /** Starts Claude Code for a run, resuming `sessionId` when given. */
  #launch(row: RunRow, text: string, sessionId?: string): void {
    const live: Live = {
      input: new InputQueue(),
      abort: new AbortController(),
      pending: new Map(),
      unanswered: new Set(),
      ending: undefined,
      costBefore: row.costUsd ?? 0,
      lastResult: undefined,
      error: undefined,
      done: Promise.resolve(),
    };
    this.#live.set(row.id, live);
    live.input.push(this.#userMessage(live, text));
    const options: Options = {
      cwd: row.folder,
      abortController: live.abort,
      permissionMode: SDK_MODES[row.permissionMode],
      canUseTool: (tool, input, { signal }) =>
        this.#ask(row.id, live, tool, input, signal),
      // The user's and the folder's settings, CLAUDE.md and MCP servers
      // load as they do in a terminal.
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      env: this.#env,
      ...(row.model ? { model: row.model } : {}),
      ...(sessionId ? { resume: sessionId } : {}),
    };
    const endWork = this.#tracker?.begin();
    live.done = this.#follow(row.id, live, options).finally(() => endWork?.());
  }

  async #follow(id: string, live: Live, options: Options): Promise<void> {
    let thrown: unknown;
    try {
      const path = await this.#claudePath();
      if (!path) live.error = NO_CLAUDE_TEXT;
      else if (live.ending === undefined && !live.abort.signal.aborted) {
        for await (const message of this.#query({
          prompt: live.input,
          options: { ...options, pathToClaudeCodeExecutable: path },
        })) {
          this.#handle(id, live, message);
        }
      }
    } catch (error) {
      thrown = error;
      // Leave nothing running when the run cannot follow it any more.
      live.abort.abort();
    }
    live.input.end();
    if (this.#live.get(id) !== live) return; // Already cut off at shutdown.
    try {
      for (const pending of live.pending.values())
        this.#settle(id, live, pending, {
          behavior: 'deny',
          message: 'The run ended.',
        });
      this.#live.delete(id);
      if (this.#exists(id)) this.#finish(id, live, thrown);
    } catch (error) {
      this.#live.delete(id);
      console.error('[host] could not record the end of a run', error);
    }
  }

  #finish(id: string, live: Live, thrown: unknown): void {
    let status: RunStatus;
    let error: string | null = null;
    let note: string | undefined;
    if (live.ending === 'stop') {
      status = 'stopped';
      note = 'Stopped.';
    } else if (live.ending === 'shutdown') {
      status = 'interrupted';
      note = 'Ariadne stopped while this run was working. Reply to resume it.';
    } else if (live.error) {
      status = 'failed';
      error = live.error;
    } else if (thrown !== undefined) {
      status = 'failed';
      error = cap(
        `Claude Code stopped: ${thrown instanceof Error ? thrown.message : String(thrown)}`,
        MAX_ERROR_CHARS,
      );
    } else if (!live.lastResult) {
      status = 'failed';
      error = 'Claude Code ended without finishing.';
    } else if (live.lastResult.isError) {
      status = 'failed';
      error = cap(
        live.lastResult.text || 'Claude Code failed.',
        MAX_ERROR_CHARS,
      );
    } else {
      status = 'done';
    }
    if (note) this.#append(id, [{ kind: 'note', text: note }]);
    this.#update(id, { status, error, endedAt: this.#now().toISOString() });
    this.#announce(id);
  }

  #handle(id: string, live: Live, message: SDKMessage): void {
    if (
      'session_id' in message &&
      typeof message.session_id === 'string' &&
      message.session_id &&
      this.#require(id).sessionId !== message.session_id
    )
      this.#update(id, { sessionId: message.session_id });

    if (message.type === 'system' && message.subtype === 'init') {
      this.#append(id, [
        {
          kind: 'note',
          text: `Claude Code ${message.claude_code_version} started.`,
        },
      ]);
      // Runs only ever use the user's subscription. A key can still come
      // from Claude Code's own settings (an `env` block, `apiKeyHelper`):
      // end the run before its first request rather than bill an API account.
      if (!SUBSCRIPTION_SOURCES.has(message.apiKeySource)) {
        live.error = `Claude Code would sign in with an API key (${message.apiKeySource}), not your Claude subscription. Remove the key from Claude Code's settings, run \`claude auth login\`, then reply to try again.`;
        this.#fail(id, live);
      }
      return;
    }

    if (message.type === 'assistant') {
      if (message.error) {
        live.error =
          ERROR_TEXT[message.error] ?? `Claude Code reported ${message.error}.`;
      }
      const events: NewEvent[] = [];
      const files: Omit<RunFile, 'at'>[] = [];
      for (const block of message.message.content) {
        if (block.type === 'text' && block.text.trim()) {
          events.push({ kind: 'text', text: cap(block.text, MAX_TEXT_CHARS) });
        } else if (block.type === 'tool_use') {
          events.push({
            kind: 'tool',
            toolUseId: block.id,
            name: block.name,
            input: json(block.input, MAX_TOOL_CHARS),
          });
          const file = this.#fileOf(id, block.name, block.input);
          if (file) files.push(file);
        }
      }
      this.#append(id, events, files);
      return;
    }

    if (message.type === 'user' && !('isReplay' in message)) {
      const content = message.message.content;
      if (!Array.isArray(content)) return;
      const events: NewEvent[] = [];
      for (const block of content) {
        if (block.type !== 'tool_result') continue;
        events.push({
          kind: 'toolResult',
          toolUseId: block.tool_use_id,
          text: cap(resultText(block.content), MAX_TOOL_CHARS),
          isError: block.is_error === true,
        });
      }
      this.#append(id, events);
      return;
    }

    if (message.type === 'result') {
      const isError = message.is_error || message.subtype !== 'success';
      const text =
        message.subtype === 'success'
          ? message.result
          : message.errors.join('\n');
      live.lastResult = { isError, text };
      // A turn that ended well outweighs errors Claude Code recovered from.
      if (!isError && live.ending === undefined) live.error = undefined;
      this.#append(id, [
        {
          kind: 'result',
          text: cap(text, MAX_TEXT_CHARS),
          isError,
          turns: message.num_turns,
        },
      ]);
      this.#update(id, { costUsd: live.costBefore + message.total_cost_usd });
      // The turn answered these messages. Once nothing is left unanswered,
      // end the input so Claude Code exits instead of waiting.
      // Claude Code may not echo the ids; then count everything answered
      // rather than wait for an answer that never comes.
      const answered =
        'user_message_uuids' in message
          ? message.user_message_uuids
          : undefined;
      if (answered?.some((uuid) => live.unanswered.has(uuid)))
        for (const uuid of answered) live.unanswered.delete(uuid);
      else live.unanswered.clear();
      if (live.unanswered.size === 0) live.input.end();
      this.#announce(id);
    }
  }

  #fileOf(
    id: string,
    tool: string,
    input: unknown,
  ): Omit<RunFile, 'at'> | undefined {
    const spec = FILE_TOOLS[tool];
    if (!spec || typeof input !== 'object' || input === null) return undefined;
    const path = (input as Record<string, unknown>)[spec.field];
    if (typeof path !== 'string' || !path || path.includes('\0'))
      return undefined;
    const folder = this.#require(id).folder;
    const absolute = resolve(folder, path);
    const inside = relative(folder, absolute);
    return {
      path:
        inside && !inside.startsWith('..') && !isAbsolute(inside)
          ? inside
          : absolute,
      change: spec.change,
    };
  }

  /** Asks the user about a tool call and waits for the answer. */
  #ask(
    id: string,
    live: Live,
    tool: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<PermissionResult> {
    if (live.ending !== undefined || signal.aborted)
      return Promise.resolve({ behavior: 'deny', message: 'The run ended.' });
    const request: RunPermissionRequest = {
      requestId: randomUUID(),
      tool,
      input: json(input, MAX_TOOL_CHARS),
      at: this.#now().toISOString(),
    };
    return new Promise((resolvePermission) => {
      const pending: PendingRequest = {
        request,
        resolve: (result) =>
          resolvePermission(
            result.behavior === 'allow'
              ? { behavior: 'allow', updatedInput: input }
              : result,
          ),
      };
      live.pending.set(request.requestId, pending);
      signal.addEventListener(
        'abort',
        () =>
          this.#settle(id, live, pending, {
            behavior: 'deny',
            message: 'Cancelled.',
          }),
        { once: true },
      );
      this.#append(id, [
        {
          kind: 'permission',
          requestId: request.requestId,
          tool,
          answer: 'asked',
        },
      ]);
      this.#update(id, { status: 'waiting' });
      this.#announce(id);
    });
  }

  #settle(
    id: string,
    live: Live,
    pending: PendingRequest,
    result: PermissionResult,
  ): void {
    if (live.pending.get(pending.request.requestId) !== pending) return;
    live.pending.delete(pending.request.requestId);
    pending.resolve(result);
    if (!this.#exists(id)) return;
    this.#append(id, [
      {
        kind: 'permission',
        requestId: pending.request.requestId,
        tool: pending.request.tool,
        answer: result.behavior === 'allow' ? 'allowed' : 'denied',
      },
    ]);
    if (live.pending.size === 0 && this.#require(id).status === 'waiting')
      this.#update(id, { status: 'running' });
    this.#announce(id);
  }

  /** Ends a run that cannot go on; `live.error` says why. */
  #fail(id: string, live: Live): void {
    for (const pending of live.pending.values())
      this.#settle(id, live, pending, {
        behavior: 'deny',
        message: 'The run ended.',
        interrupt: true,
      });
    live.input.end();
    live.abort.abort();
  }

  #end(id: string, live: Live, why: 'stop' | 'shutdown'): void {
    live.ending = why;
    for (const pending of live.pending.values())
      this.#settle(id, live, pending, {
        behavior: 'deny',
        message: 'The user stopped the run.',
        interrupt: true,
      });
    live.input.end();
    live.abort.abort();
  }

  #userMessage(live: Live, text: string): SDKUserMessage {
    const uuid = randomUUID();
    live.unanswered.add(uuid);
    return {
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
      uuid,
      origin: { kind: 'human' },
    } as SDKUserMessage;
  }

  #exists(id: string): boolean {
    return (
      this.#db
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(eq(agentRuns.id, id))
        .get() !== undefined
    );
  }

  #require(id: string): RunRow {
    const row = this.#db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, id))
      .get();
    if (!row) throw new RunError('That run does not exist');
    return row;
  }

  #update(id: string, fields: Partial<RunRow>): void {
    this.#db
      .update(agentRuns)
      .set({ ...fields, updatedAt: this.#now().toISOString() })
      .where(eq(agentRuns.id, id))
      .run();
  }

  /** Stores events and files, then tells listeners. */
  #append(
    id: string,
    events: NewEvent[],
    files: Omit<RunFile, 'at'>[] = [],
  ): void {
    if (events.length === 0 && files.length === 0) return;
    const at = this.#now().toISOString();
    const stored = this.#db.transaction((tx) => {
      const rows = events.map((event) =>
        tx
          .insert(agentRunEvents)
          .values({
            runId: id,
            at,
            kind: event.kind,
            data: JSON.stringify(event),
          })
          .returning()
          .get()!,
      );
      for (const file of files)
        tx.insert(agentRunFiles)
          .values({ runId: id, ...file, at })
          .onConflictDoUpdate({
            target: [agentRunFiles.runId, agentRunFiles.path],
            // A file the run wrote stays written, whatever it did next.
            set: {
              at,
              change: sql`CASE WHEN ${agentRunFiles.change} = 'written' THEN 'written' ELSE excluded.change END`,
            },
          })
          .run();
      return rows;
    });
    const changed = files.map((file) => ({ ...file, at }));
    this.#emit({
      kind: 'events',
      runId: id,
      events: stored.map(toEvent),
      files: changed,
    });
  }

  /** Tells listeners about the run as it is now, and returns it. */
  #announce(id: string): AgentRun {
    const run = this.get(id);
    this.#emit({ kind: 'run', run });
    return run;
  }

  #emit(change: RunChange): void {
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] run listener failed', error);
      }
    }
  }

  #toRun(row: RunRow): AgentRun {
    const live = this.#live.get(row.id);
    return {
      id: row.id,
      projectId: row.projectId,
      taskId: row.taskId,
      folder: row.folder,
      title: row.title,
      model: row.model,
      permissionMode: row.permissionMode,
      status: row.status,
      sessionId: row.sessionId,
      error: row.error,
      costUsd: row.costUsd,
      pending: live
        ? [...live.pending.values()].map((pending) => pending.request)
        : [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      endedAt: row.endedAt,
    };
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;
type NewEvent = DistributiveOmit<RunEvent, 'id' | 'runId' | 'at'>;

function toEvent(row: typeof agentRunEvents.$inferSelect): RunEvent {
  const data = JSON.parse(row.data) as NewEvent;
  return { ...data, id: row.id, runId: row.runId, at: row.at } as RunEvent;
}

/** The Agent SDK, loaded on first use so a host that never runs one skips it. */
const defaultQuery: RunQuery = (params) => {
  async function* run(): AsyncGenerator<SDKMessage> {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    yield* query(params);
  }
  return run();
};
