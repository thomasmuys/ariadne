import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import {
  KeyProviderId,
  PROVIDERS,
  type AiChoice,
  type ChatId,
  type ChatMessage,
  type HostEvent,
  type ProviderId,
  type ProviderStatus,
  type RpcMethodName,
} from '@ariadne/contracts';
import { APICallError, isStepCount, streamText, type LanguageModel } from 'ai';
import {
  LOCAL_LABEL,
  LocalModels,
  NO_TOOLS_NOTE,
  localChatError,
  localModel,
  refusedTools,
} from './local.ts';
import { pageTools } from './tools.ts';
import type { MeaningSearch } from '../semantic.ts';
import type { CommentStore } from '../comments.ts';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { providerKeys } from '../db/schema.ts';
import type { Memory } from '../memory.ts';
import type { PageStore } from '../pages.ts';
import { RpcError, type RpcHandlers } from '../rpc.ts';
import type { TaskStore } from '../tasks/store.ts';

/**
 * Builds the model to call. `access` is the API key, or for a local server
 * its address. Tests pass a fake one.
 */
export type ModelFactory = (
  provider: ProviderId,
  model: string,
  access: string,
) => LanguageModel;

export const providerModel: ModelFactory = (provider, model, access) => {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey: access })(model);
    case 'openai':
      return createOpenAI({ apiKey: access })(model);
    case 'google':
      return createGoogleGenerativeAI({ apiKey: access })(model);
    case 'local':
      return localModel(access, model);
  }
};

/** Most replies streaming at once, across all clients. */
const MAX_RUNNING_CHATS = 8;

/** How long a reply may go quiet before it counts as stalled. */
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

export interface ChatRequest {
  chatId: ChatId;
  provider: ProviderId;
  model: string;
  system?: string | undefined;
  messages: ChatMessage[];
  /** The open page, which the model may read and edit. */
  pageId?: string | undefined;
}

type ChatEvent = Extract<
  HostEvent,
  { event: 'ai.delta' | 'ai.note' | 'ai.finished' }
>;

/** A single answer the host asks for itself, without tools. */
export interface Completion {
  instructions: string;
  prompt: string;
  maxOutputTokens: number;
  signal?: AbortSignal | undefined;
}

/** Most text one `complete` call keeps, whatever the model sends. */
const MAX_COMPLETION_CHARS = 50_000;

/** Most model calls in one reply, counting each round of tool use. */
const MAX_STEPS = 6;

interface RunningChat {
  owner: unknown;
  abort: AbortController;
}

/**
 * Holds provider keys and streams chat replies. Keys stay in the host:
 * clients only learn whether one is set and its last four characters.
 */
export class AiService {
  #db: WorkspaceDb;
  #model: ModelFactory;
  #running = new Map<ChatId, RunningChat>();
  #timeouts: ChatTimeouts;
  #pages: PageStore | undefined;
  #tasks: TaskStore | undefined;
  #semantic: MeaningSearch | undefined;
  #comments: CommentStore | undefined;
  #memory: Pick<Memory, 'prompt'> | undefined;
  readonly local: LocalModels;

  constructor({
    db,
    model = providerModel,
    timeouts = DEFAULT_TIMEOUTS,
    pages,
    tasks,
    semantic,
    comments,
    memory,
    local = new LocalModels({ db }),
  }: {
    db: WorkspaceDb;
    model?: ModelFactory;
    timeouts?: ChatTimeouts;
    /** Lets the model read and edit the open page. */
    pages?: PageStore;
    /** Lets the model create tasks from the open page. */
    tasks?: TaskStore;
    /** Lets the model look for related pages and tasks. */
    semantic?: MeaningSearch | undefined;
    /** Lets the model read and answer comments on the open page. */
    comments?: CommentStore | undefined;
    /** The user's Memory page, sent with every question. */
    memory?: Pick<Memory, 'prompt'> | undefined;
    /** The model server on this computer. */
    local?: LocalModels;
  }) {
    this.local = local;
    this.#comments = comments;
    this.#memory = memory;
    this.#db = db;
    this.#pages = pages;
    this.#tasks = tasks;
    this.#semantic = semantic;
    this.#model = model;
    this.#timeouts = timeouts;
  }

  providers(): ProviderStatus[] {
    const rows = this.#db.select().from(providerKeys).all();
    return KeyProviderId.options.map((id) =>
      status(id, rows.find((row) => row.provider === id)?.key),
    );
  }

  setKey(provider: KeyProviderId, key: string | null): ProviderStatus {
    if (key === null) {
      this.#db
        .delete(providerKeys)
        .where(eq(providerKeys.provider, provider))
        .run();
      return status(provider, undefined);
    }
    const updatedAt = new Date().toISOString();
    this.#db
      .insert(providerKeys)
      .values({ provider, key, updatedAt })
      .onConflictDoUpdate({
        target: providerKeys.provider,
        set: { key, updatedAt },
      })
      .run();
    return status(provider, key);
  }

  /**
   * Starts streaming a reply. `send` gets the reply's events; `owner` is the
   * client that asked, so its chats stop when it goes away.
   */
  chat(
    request: ChatRequest,
    owner: unknown,
    send: (event: ChatEvent) => void,
  ): void {
    const { chatId, provider } = request;
    if (this.#running.has(chatId)) {
      throw new RpcError('bad_request', 'That chat is already answering');
    }
    if (this.#running.size >= MAX_RUNNING_CHATS) {
      throw new RpcError('bad_request', 'Too many replies at once');
    }
    const key = this.#access(provider);
    if (!key) {
      throw new RpcError('bad_request', `Add a ${label(provider)} key first`);
    }
    const model = this.#model(provider, request.model, key);
    const abort = new AbortController();
    this.#running.set(chatId, { owner, abort });
    void this.#stream({
      request,
      model,
      access: key,
      signal: abort.signal,
      send,
    })
      .catch((error: unknown) =>
        console.error('[host] chat failed', describeError(error, request, key)),
      )
      .finally(() => this.#running.delete(chatId));
  }

  /**
   * One answer, without tools, for work the host does itself (mail triage
   * and reply drafts). Throws an `RpcError` in words for the user, which
   * never holds the key.
   */
  async complete(
    choice: AiChoice,
    { instructions, prompt, maxOutputTokens, signal }: Completion,
  ): Promise<string> {
    const access = this.#access(choice.provider);
    if (!access)
      throw new RpcError(
        'bad_request',
        `Add your ${label(choice.provider)} key first, in Settings under AI.`,
      );
    const model = this.#model(choice.provider, choice.model, access);
    let text = '';
    let error: unknown;
    try {
      const result = streamText({
        model,
        instructions,
        prompt,
        maxOutputTokens,
        ...(signal ? { abortSignal: signal } : {}),
        maxRetries: 1,
        timeout: this.#timeouts,
        // See `#pass`: the default logs the key and the prompt.
        onError: () => {},
      });
      for await (const part of result.stream) {
        if (part.type === 'text-delta') {
          text += part.text;
          // A local server may ignore `maxOutputTokens`: stop reading.
          if (text.length >= MAX_COMPLETION_CHARS) break;
        } else if (part.type === 'error') error = part.error;
        else if (part.type === 'abort' && !signal?.aborted)
          throw new RpcError(
            'bad_request',
            `${label(choice.provider)} stopped responding. Try again.`,
          );
      }
    } catch (caught) {
      if (caught instanceof RpcError) throw caught;
      error = caught;
    }
    if (signal?.aborted) throw new RpcError('bad_request', 'Stopped.');
    if (error !== undefined)
      throw new RpcError('bad_request', describeError(error, choice, access));
    return text.slice(0, MAX_COMPLETION_CHARS);
  }

  /** Stops a reply. Only the client that started it may. */
  cancel(chatId: ChatId, owner: unknown): boolean {
    const chat = this.#running.get(chatId);
    if (!chat || chat.owner !== owner) return false;
    chat.abort.abort();
    return true;
  }

  /** Stops every reply a client started, when it disconnects. */
  cancelAll(owner: unknown): void {
    for (const chat of this.#running.values()) {
      if (chat.owner === owner) chat.abort.abort();
    }
  }

  async #stream({
    request,
    model,
    access,
    signal,
    send,
  }: {
    request: ChatRequest;
    model: LanguageModel;
    /** The key, or a local server's address. */
    access: string;
    signal: AbortSignal;
    send: (event: ChatEvent) => void;
  }): Promise<void> {
    const { chatId, provider } = request;
    const tools = this.#tools(request, send);
    let pass = await this.#pass({ request, model, tools, signal, send });
    if (
      tools &&
      provider === 'local' &&
      !pass.wrote &&
      refusedTools(pass.error)
    ) {
      // Many local models cannot use tools. The page's text is in the
      // instructions, so they can still answer about it.
      send({
        type: 'event',
        event: 'ai.note',
        data: { chatId, text: NO_TOOLS_NOTE },
      });
      pass = await this.#pass({ request, model, signal, send });
    }
    let error =
      pass.error === undefined
        ? undefined
        : describeError(pass.error, request, access);
    // Aborted without the client asking: a timeout.
    if (pass.stopped && !signal.aborted && error === undefined) {
      error = `${label(provider)} stopped responding. Try again.`;
    }
    // Free the slot before saying so, so the client can ask again at once.
    this.#running.delete(chatId);
    send({
      type: 'event',
      event: 'ai.finished',
      data: {
        chatId,
        ...(signal.aborted ? { cancelled: true } : {}),
        ...(error !== undefined && !signal.aborted ? { error } : {}),
      },
    });
  }

  /** The tools for the open page, if there is one. */
  #tools({ chatId, pageId }: ChatRequest, send: (event: ChatEvent) => void) {
    if (!pageId || !this.#pages) return undefined;
    return pageTools({
      pages: this.#pages,
      pageId,
      note: (text) =>
        send({ type: 'event', event: 'ai.note', data: { chatId, text } }),
      tasks: this.#tasks,
      semantic: this.#semantic,
      comments: this.#comments,
    });
  }

  /** Streams one answer to the client. Errors come back, not thrown. */
  async #pass({
    request: { chatId, system, messages },
    model,
    tools,
    signal,
    send,
  }: {
    request: ChatRequest;
    model: LanguageModel;
    tools?: ReturnType<typeof pageTools> | undefined;
    signal: AbortSignal;
    send: (event: ChatEvent) => void;
  }): Promise<{ error: unknown; stopped: boolean; wrote: boolean }> {
    let error: unknown;
    let stopped = false;
    const instructions = [system, this.#memory?.prompt()]
      .filter(Boolean)
      .join('\n\n');
    // Text from a later step starts a new paragraph.
    let wrote = false;
    let newStep = false;
    try {
      const result = streamText({
        model,
        ...(instructions ? { instructions } : {}),
        messages,
        ...(tools ? { tools, stopWhen: isStepCount(MAX_STEPS) } : {}),
        abortSignal: signal,
        maxRetries: 1,
        timeout: this.#timeouts,
        // The default logs the whole error, which can hold the key and the
        // prompt. Errors still arrive as parts below.
        onError: () => {},
      });
      for await (const part of result.stream) {
        if (part.type === 'text-delta' && part.text) {
          const text = newStep && wrote ? `\n\n${part.text}` : part.text;
          wrote = true;
          newStep = false;
          send({ type: 'event', event: 'ai.delta', data: { chatId, text } });
        } else if (part.type === 'finish-step') {
          newStep = true;
        } else if (part.type === 'error') {
          error = part.error;
        } else if (part.type === 'abort') {
          stopped = true;
        }
      }
    } catch (caught) {
      if (!signal.aborted) error = caught;
    }
    return { error, stopped, wrote };
  }

  /** The key, or for the local server its address. */
  #access(provider: ProviderId): string | undefined {
    if (provider === 'local') return this.local.url();
    return this.#db
      .select({ key: providerKeys.key })
      .from(providerKeys)
      .where(eq(providerKeys.provider, provider))
      .get()?.key;
  }
}

type AiMethod = Extract<RpcMethodName, `ai.${string}`>;

/**
 * The `ai.*` RPC methods: thin adapters over `AiService`. `send` gives the
 * client that asked its reply's events.
 */
export function aiHandlers<C>(
  ai: AiService,
  send: (client: C, event: ChatEvent) => void,
): Pick<RpcHandlers<C>, AiMethod> {
  return {
    'ai.providers': () => ai.providers(),
    'ai.setKey': ({ provider, key }) => ai.setKey(provider, key),
    'ai.chat': (request, client) => {
      ai.chat(request, client, (event) => send(client, event));
      return { chatId: request.chatId };
    },
    'ai.localServer': () => ai.local.server(),
    'ai.setLocalServer': ({ url }) => {
      ai.local.setUrl(url);
      return ai.local.server();
    },
    'ai.cancel': ({ chatId }, client) => ({
      cancelled: ai.cancel(chatId, client),
    }),
  };
}

function status(id: KeyProviderId, key: string | undefined): ProviderStatus {
  return { id, hasKey: key !== undefined, keyHint: key ? key.slice(-4) : null };
}

function label(provider: ProviderId): string {
  if (provider === 'local') return LOCAL_LABEL;
  return PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
}

/** A short reason for the user. Never includes the key. */
export function describeError(
  error: unknown,
  { provider, model }: Pick<ChatRequest, 'provider' | 'model'>,
  key: string,
): string {
  const cause =
    error instanceof Error && 'lastError' in error ? error.lastError : error;
  if (provider === 'local') {
    // A local server's address is no secret, and blanking it hides the cause.
    return localChatError(cause, key, model) ?? failure(LOCAL_LABEL, cause);
  }
  const name = label(provider);
  if (APICallError.isInstance(cause)) {
    if (cause.statusCode === 401 || cause.statusCode === 403) {
      return `${name} refused the key. Check it in AI settings.`;
    }
    if (cause.statusCode === 404) return `${name} does not know that model.`;
  }
  return failure(name, cause, key);
}

/** The reason for any provider's failure, with `secret` blanked out. */
function failure(name: string, cause: unknown, secret?: string): string {
  if (APICallError.isInstance(cause) && cause.statusCode === 429)
    return `${name} is rate limiting requests. Try again shortly.`;
  const message = cause instanceof Error ? cause.message : String(cause);
  const clean = (
    secret === undefined ? message : message.split(secret).join('…')
  ).slice(0, 300);
  return `${name} failed: ${clean || 'unknown error'}`;
}
