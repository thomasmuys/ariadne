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
} from '@ariadne/contracts';
import { APICallError, streamText, type LanguageModel } from 'ai';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { providerKeys } from './db/schema.ts';
import { RpcError } from './rpc.ts';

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
}

type ChatEvent = Extract<HostEvent, { event: 'ai.delta' | 'ai.finished' }>;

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

  constructor({
    db,
    model = providerModel,
    timeouts = DEFAULT_TIMEOUTS,
  }: {
    db: WorkspaceDb;
    model?: ModelFactory;
    timeouts?: ChatTimeouts;
  }) {
    this.#db = db;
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
    { chatId, provider, system, messages }: ChatRequest,
    model: LanguageModel,
    key: string,
    signal: AbortSignal,
    send: (event: ChatEvent) => void,
  ): Promise<void> {
    let error: string | undefined;
    let stopped = false;
    try {
      const result = streamText({
        model,
        ...(system ? { instructions: system } : {}),
        messages,
        abortSignal: signal,
        maxRetries: 1,
        timeout: this.#timeouts,
        // The default logs the whole error, which can hold the key and the
        // prompt. Errors still arrive as parts below.
        onError: () => {},
      });
      for await (const part of result.fullStream) {
        if (part.type === 'text-delta' && part.text) {
          send({
            type: 'event',
            event: 'ai.delta',
            data: { chatId, text: part.text },
          });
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
    error instanceof Error && 'lastError' in error
      ? (error.lastError as unknown)
      : error;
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
