import type { AiChoice, RpcMethodName } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { isStepCount, streamText, type LanguageModel, type ToolSet } from 'ai';
import {
  claudeAccess,
  claudeComplete,
  ClaudeCompletionError,
  type ClaudeAccess,
} from '../claude-code/claude-complete.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { RpcError, type RpcHandlers } from '../rpc.ts';
import type { Env } from './sign-in-folder.ts';
import {
  modelServerUsage,
  type UsageBatch,
  type UsageReport,
} from '../usage/reports.ts';
import type { UsageStore } from '../usage/store.ts';
import type { LimitReport } from '../usage/limit-reports.ts';
import {
  LOCAL_LABEL,
  LocalModels,
  localChatError,
  localModel,
  refusedTools,
} from './local.ts';

/**
 * Builds a model on the local server at `url`. Tests pass a fake one.
 * Ariadne never calls a provider's API with a key: the user's subscriptions
 * are reached through each company's own signed-in tool.
 */
export type ModelFactory = (model: string, url: string) => LanguageModel;

/** How long a local reply may go quiet before it counts as stalled. */
export interface ChatTimeouts {
  /** Until the first text; thinking models can take a while. */
  firstChunkMs: number;
  /** Between later pieces of text. */
  chunkMs: number;
}
const DEFAULT_TIMEOUTS: ChatTimeouts = {
  firstChunkMs: 180_000,
  chunkMs: 60_000,
};

/** A single answer the host asks for itself, without tools. */
export interface Completion {
  instructions: string;
  prompt: string;
  maxOutputTokens: number;
  signal?: AbortSignal | undefined;
  /** Takes each piece of text as it streams in, for an answer shown live. */
  onText?: ((text: string) => void) | undefined;
  /** The project asked in: Claude signs in as its identity. */
  projectId?: string | null | undefined;
}

/** A reply with tools from a local model, which the assistant asks for. */
export interface ToolReply {
  instructions: string;
  prompt: string;
  tools: ToolSet;
  /** Most model calls, counting each round of tool use. */
  maxSteps: number;
  signal: AbortSignal;
  onText: (text: string) => void;
  /** The model refused tools and answers again without them. */
  onNoTools: () => void;
}

/** Where the tokens of the answers the host asks for itself are kept. */
export interface CompletionSpending {
  store: Pick<UsageStore, 'record' | 'limits'>;
  /**
   * Who an answer for the project (none: outside every project) spends
   * as: its identity, and the Claude Code connection it signs in with.
   */
  spender: (projectId: string | null) => {
    identityId: string | null;
    connection: string | null;
  };
}

/** Most text one answer keeps, whatever the model sends. */
const MAX_COMPLETION_CHARS = 50_000;

/** Why a Claude answer can't start, when its connection is gone. */
const removedConnectionText = (projectId: string | null) =>
  `The Claude Code connection of ${projectId === null ? 'your default identity' : "this project's identity"} was removed. Pick another one in Settings › Identities.`;

/** Set by migration 0038 when it removed saved API keys. */
const REMOVED_KEYS = 'ai.removedKeys';

/**
 * The AI the host asks itself (Mail's triage and drafts), and the local
 * model server's replies for the assistant. Claude answers through the
 * user's own signed-in Claude Code; a local model through the server on
 * this computer.
 */
export class AiService {
  #db: WorkspaceDb;
  #model: ModelFactory;
  #timeouts: ChatTimeouts;
  #claude: ClaudeAccess;
  #signIn: (projectId: string | null) => Env | undefined;
  #usage: CompletionSpending | undefined;
  readonly local: LocalModels;

  constructor({
    db,
    model = (name, url) => localModel(url, name),
    timeouts = DEFAULT_TIMEOUTS,
    claude = claudeAccess(),
    local = new LocalModels({ db }),
    signIn = () => ({}),
    usage,
  }: {
    db: WorkspaceDb;
    model?: ModelFactory;
    timeouts?: ChatTimeouts;
    /** The user's Claude Code, or a stand-in in tests. */
    claude?: ClaudeAccess;
    /** The model server on this computer. */
    local?: LocalModels;
    /**
     * What the Claude Code connection of the project's identity (the
     * default identity's for none) sets over Claude Code's environment;
     * undefined once that connection is removed.
     */
    signIn?: (projectId: string | null) => Env | undefined;
    /** Keeps what `complete` spends; nothing is kept without it. */
    usage?: CompletionSpending | undefined;
  }) {
    this.#signIn = signIn;
    this.#usage = usage;
    this.#db = db;
    this.#model = model;
    this.#timeouts = timeouts;
    this.#claude = claude;
    this.local = local;
  }

  /**
   * Whether migration 0038 removed API keys an older version saved. Says
   * so once: the note is gone after the first read.
   */
  removedKeys(): boolean {
    const row = this.#db
      .delete(workspaceMeta)
      .where(eq(workspaceMeta.key, REMOVED_KEYS))
      .returning()
      .all();
    return row.length > 0;
  }

  /**
   * One answer, without tools, for work the host does itself (mail triage
   * and reply drafts, Ask AI). Throws an `RpcError` in words for the user.
   * What it spent is kept, failed and stopped answers included.
   */
  async complete(choice: AiChoice, completion: Completion): Promise<string> {
    const projectId = completion.projectId ?? null;
    const spent = (usage: UsageBatch) =>
      this.#recordUsage(choice, projectId, usage);
    if (choice.provider === 'claude') {
      const overlay = this.#signIn(projectId);
      if (overlay === undefined)
        throw new RpcError('bad_request', removedConnectionText(projectId));
      try {
        const claude = {
          ...this.#claude,
          env: { ...this.#claude.env, ...overlay },
        };
        return await claudeComplete(claude, {
          model: choice.model,
          instructions: completion.instructions,
          prompt: completion.prompt,
          maxChars: MAX_COMPLETION_CHARS,
          signal: completion.signal,
          onText: completion.onText,
          onUsage: spent,
          onLimit: (limit) => this.#recordLimit(projectId, limit),
        });
      } catch (error) {
        if (error instanceof ClaudeCompletionError)
          throw new RpcError('bad_request', error.message);
        throw error;
      }
    }
    return this.#completeLocally(choice.model, completion, spent);
  }

  /** Keeps a usage window Claude Code reported with an answer. */
  #recordLimit(projectId: string | null, limit: LimitReport): void {
    if (!this.#usage) return;
    try {
      const { connection } = this.#usage.spender(projectId);
      this.#usage.store.limits.report(
        { tool: 'claude', account: connection ?? 'claude' },
        [limit],
      );
    } catch (error) {
      console.error("[host] could not record an answer's limits", error);
    }
  }

  /** Keeps what an answer spent, on no run or conversation. */
  #recordUsage(
    choice: AiChoice,
    projectId: string | null,
    batch: UsageBatch,
  ): void {
    if (!this.#usage || batch.reports.length === 0) return;
    try {
      const { identityId, connection } = this.#usage.spender(projectId);
      this.#usage.store.record({
        ...batch,
        // The model asked for names the tokens when the tool did not.
        reports: batch.reports.map((report) => ({
          ...report,
          model: report.model ?? choice.model,
        })),
        owner: {
          tool: choice.provider,
          connection:
            choice.provider === 'claude'
              ? (connection ?? choice.provider)
              : choice.provider,
          identityId,
          projectId,
        },
        // An answer keeps no session: it counts in no run, chat or session.
        sessionId: null,
      });
    } catch (error) {
      console.error("[host] could not record an answer's usage", error);
    }
  }

  /**
   * A reply with workspace `tools` from a local model, for the assistant.
   * A model that refuses tools answers again without them, after
   * `onNoTools`. The error is in words for the user; a stopped reply has
   * none. Claude answers the assistant through Claude Code itself.
   */
  async reply(
    choice: AiChoice,
    {
      instructions,
      prompt,
      tools,
      maxSteps,
      signal,
      onText,
      onNoTools,
    }: ToolReply,
  ): Promise<{ text: string; error: string | undefined; usage: UsageBatch }> {
    if (choice.provider !== 'local')
      return {
        text: '',
        error: 'Claude answers through Claude Code.',
        usage: { cumulative: false, reports: [] },
      };
    const url = this.local.url();
    const model = this.#model(choice.model, url);
    const pass = (withTools: boolean) =>
      this.#pass({
        model,
        modelId: choice.model,
        instructions,
        prompt,
        tools: withTools ? tools : undefined,
        maxSteps,
        signal,
        onText,
      });
    let result = await pass(true);
    const steps = [...result.steps];
    if (retryWithoutTools(result)) {
      onNoTools();
      result = await pass(false);
      steps.push(...result.steps);
    }
    return {
      text: result.text,
      error: passError(result, choice.model, url, signal),
      usage: { cumulative: false, reports: steps },
    };
  }

  async #completeLocally(
    modelName: string,
    { instructions, prompt, maxOutputTokens, signal, onText }: Completion,
    spent: (usage: UsageBatch) => void,
  ): Promise<string> {
    const url = this.local.url();
    const model = this.#model(modelName, url);
    let text = '';
    let error: unknown;
    const steps: UsageReport[] = [];
    try {
      const result = streamText({
        model,
        instructions,
        prompt,
        maxOutputTokens,
        ...(signal ? { abortSignal: signal } : {}),
        maxRetries: 1,
        timeout: this.#timeouts,
        // The default logs the whole error, prompt included.
        onError: () => {},
        onStepEnd: (step) => {
          steps.push(...modelServerUsage(step.usage, modelName).reports);
        },
      });
      for await (const part of result.stream) {
        if (part.type === 'text-delta') {
          text += part.text;
          onText?.(part.text);
          // A local server may ignore `maxOutputTokens`: stop reading.
          if (text.length >= MAX_COMPLETION_CHARS) break;
        } else if (part.type === 'error') error = part.error;
        else if (part.type === 'abort' && !signal?.aborted)
          throw new RpcError(
            'bad_request',
            `${LOCAL_LABEL} stopped responding. Try again.`,
          );
      }
    } catch (caught) {
      if (caught instanceof RpcError) throw caught;
      error = caught;
    } finally {
      // Each model call that ended counted its tokens; one stopped
      // midway counts nothing, which costs nothing on a local model.
      spent({ cumulative: false, reports: steps });
    }
    if (signal?.aborted) throw new RpcError('bad_request', 'Stopped.');
    if (error !== undefined)
      throw new RpcError('bad_request', describeError(error, modelName, url));
    return text.slice(0, MAX_COMPLETION_CHARS);
  }

  /**
   * Streams one answer, giving `onText` each piece of text. Text from a
   * later step starts a new paragraph. Errors come back, not thrown.
   */
  async #pass({
    model,
    modelId,
    instructions,
    prompt,
    tools,
    maxSteps,
    signal,
    onText,
  }: {
    model: LanguageModel;
    /** Its name, which its tokens are counted for. */
    modelId: string;
    instructions: string;
    prompt: string;
    tools?: ToolSet | undefined;
    maxSteps: number;
    signal: AbortSignal;
    onText: (text: string) => void;
  }): Promise<Pass> {
    let error: unknown;
    let stopReason: string | undefined;
    let text = '';
    let newStep = false;
    const steps: UsageReport[] = [];
    try {
      const result = streamText({
        model,
        ...(instructions ? { instructions } : {}),
        prompt,
        ...(tools ? { tools, stopWhen: isStepCount(maxSteps) } : {}),
        abortSignal: signal,
        maxRetries: 1,
        timeout: this.#timeouts,
        // The default logs the whole error, prompt included. Errors still
        // arrive as parts below.
        onError: () => {},
      });
      for await (const part of result.stream) {
        if (part.type === 'text-delta' && part.text) {
          const piece = newStep && text ? `\n\n${part.text}` : part.text;
          newStep = false;
          text += piece;
          onText(piece);
          // A local server may stream on and on: stop reading.
          if (text.length >= MAX_COMPLETION_CHARS) {
            text = text.slice(0, MAX_COMPLETION_CHARS);
            stopReason = 'The reply reached Ariadne’s length limit.';
            break;
          }
        } else if (part.type === 'finish-step') {
          if (part.finishReason === 'length')
            stopReason = 'The model reached its answer length limit.';
          newStep = true;
          steps.push(...modelServerUsage(part.usage, modelId).reports);
        } else if (part.type === 'error') {
          error = part.error;
        } else if (part.type === 'abort') {
          stopReason = `${LOCAL_LABEL} stopped responding. Try again.`;
        }
      }
    } catch (caught) {
      if (!signal.aborted) error = caught;
    }
    return { error, stopReason, wrote: text.length > 0, text, steps };
  }
}

type AiMethod = Extract<RpcMethodName, `ai.${string}`>;

/** The `ai.*` RPC methods: thin adapters over `AiService`. */
export function aiHandlers<C>(ai: AiService): Pick<RpcHandlers<C>, AiMethod> {
  return {
    'ai.localServer': () => ai.local.server(),
    'ai.setLocalServer': ({ url }) => {
      ai.local.setUrl(url);
      return ai.local.server();
    },
    'ai.removedKeys': () => ({ removed: ai.removedKeys() }),
  };
}

/** One streamed answer: what it wrote, and why it stopped short. */
interface Pass {
  error: unknown;
  /** A length limit or timeout reported without a provider error. */
  stopReason: string | undefined;
  wrote: boolean;
  text: string;
  /** The tokens each model turn took. */
  steps: UsageReport[];
}

/** Many local models refuse any request with tools: ask again without. */
const retryWithoutTools = (pass: Pass) =>
  !pass.wrote && refusedTools(pass.error);

/** Why a pass stopped short, in words for the user; none when stopped on purpose. */
function passError(
  pass: Pass,
  model: string,
  url: string,
  signal: AbortSignal,
): string | undefined {
  if (signal.aborted) return undefined;
  if (pass.error !== undefined) return describeError(pass.error, model, url);
  return pass.stopReason;
}

/** A short reason for the user about the local server's failure. */
function describeError(error: unknown, model: string, url: string): string {
  const cause =
    error instanceof Error && 'lastError' in error ? error.lastError : error;
  const known = localChatError(cause, url, model);
  if (known) return known;
  const message = cause instanceof Error ? cause.message : String(cause);
  return `${LOCAL_LABEL} failed: ${message.slice(0, 300) || 'unknown error'}`;
}
