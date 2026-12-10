import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import {
  PROVIDERS,
  type ChatId,
  type ChatMessage,
  type HostEvent,
  type ProviderId,
  type ProviderStatus,
  type RpcMethodName,
} from '@ariadne/contracts';
import { APICallError, isStepCount, streamText, type LanguageModel } from 'ai';
import { pageTools } from './ai-tools.ts';
import type { MeaningSearch } from './semantic.ts';
import type { CommentStore } from './comments.ts';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { providerKeys } from './db/schema.ts';
import type { Memory } from './memory.ts';
import type { PageStore } from './pages.ts';
import { RpcError, type RpcHandlers } from './rpc.ts';
import type { TaskStore } from './tasks/store.ts';

/** Builds the model to call. Tests pass a fake one. */
export type ModelFactory = (
  provider: ProviderId,
  model: string,
  key: string,
) => LanguageModel;

export const providerModel: ModelFactory = (provider, model, apiKey) => {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey })(model);
    case 'openai':
      return createOpenAI({ apiKey })(model);
    case 'google':
      return createGoogleGenerativeAI({ apiKey })(model);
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

  constructor({
    db,
    model = providerModel,
    timeouts = DEFAULT_TIMEOUTS,
    pages,
    tasks,
    semantic,
    comments,
    memory,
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
  }) {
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
    return PROVIDERS.map(({ id }) =>
      status(id, rows.find((row) => row.provider === id)?.key),
    );
  }

  setKey(provider: ProviderId, key: string | null): ProviderStatus {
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
    const key = this.#key(provider);
    if (!key) {
      throw new RpcError('bad_request', `Add a ${label(provider)} key first`);
    }
    const model = this.#model(provider, request.model, key);
    const abort = new AbortController();
    this.#running.set(chatId, { owner, abort });
    void this.#stream(request, model, key, abort.signal, send)
      .catch((error: unknown) =>
        console.error(
          '[host] chat failed',
          describeError(error, provider, key),
        ),
      )
      .finally(() => this.#running.delete(chatId));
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

  async #stream(
    { chatId, provider, system, messages, pageId }: ChatRequest,
    model: LanguageModel,
    key: string,
    signal: AbortSignal,
    send: (event: ChatEvent) => void,
  ): Promise<void> {
    let error: string | undefined;
    let stopped = false;
    const tools =
      pageId && this.#pages
        ? pageTools(
            this.#pages,
            pageId,
            (text) =>
              send({ type: 'event', event: 'ai.note', data: { chatId, text } }),
            this.#tasks,
            this.#semantic,
            this.#comments,
          )
        : undefined;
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
          error = describeError(part.error, provider, key);
        } else if (part.type === 'abort') {
          stopped = true;
        }
      }
    } catch (caught) {
      if (!signal.aborted) error = describeError(caught, provider, key);
    }
    // Aborted without the client asking: a timeout.
    if (stopped && !signal.aborted && error === undefined) {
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

  #key(provider: ProviderId): string | undefined {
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
    'ai.cancel': ({ chatId }, client) => ({
      cancelled: ai.cancel(chatId, client),
    }),
  };
}

function status(id: ProviderId, key: string | undefined): ProviderStatus {
  return { id, hasKey: key !== undefined, keyHint: key ? key.slice(-4) : null };
}

function label(provider: ProviderId): string {
  return PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
}

/** A short reason for the user. Never includes the key. */
export function describeError(
  error: unknown,
  provider: ProviderId,
  key: string,
): string {
  const name = label(provider);
  const cause =
    error instanceof Error && 'lastError' in error ? error.lastError : error;
  if (APICallError.isInstance(cause)) {
    if (cause.statusCode === 401 || cause.statusCode === 403) {
      return `${name} refused the key. Check it in AI settings.`;
    }
    if (cause.statusCode === 404) return `${name} does not know that model.`;
    if (cause.statusCode === 429)
      return `${name} is rate limiting requests. Try again shortly.`;
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  const clean = message.split(key).join('…').slice(0, 300);
  return `${name} failed: ${clean || 'unknown error'}`;
}
