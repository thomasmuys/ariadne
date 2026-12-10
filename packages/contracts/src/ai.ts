import { z } from 'zod';
import {
  KeyProviderId,
  LocalServerUrl,
  ModelId,
  ProviderId,
} from './models.ts';
import { PageId } from './pages.ts';
import { NoParams } from './no-params.ts';

/** Longest message, and most messages, one chat request may carry. */
export const MAX_CHAT_MESSAGE_CHARS = 200_000;
export const MAX_CHAT_MESSAGES = 200;

export const ChatId = z.uuid();
export type ChatId = z.infer<typeof ChatId>;

export const ChatMessage = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(MAX_CHAT_MESSAGE_CHARS),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const ProviderStatus = z.object({
  id: KeyProviderId,
  /** Whether the host holds a key for it. The key itself never leaves the host. */
  hasKey: z.boolean(),
  /** The key's last four characters, to tell keys apart. */
  keyHint: z.string().max(4).nullable(),
});
export type ProviderStatus = z.infer<typeof ProviderStatus>;

/** A provider API key as pasted: printable ASCII, no spaces. */
export const ProviderKey = z
  .string()
  .trim()
  .regex(/^[\x21-\x7e]{8,512}$/, 'Not an API key');

/** Most models listed from one local server. */
export const MAX_LOCAL_MODELS = 500;

/** The local model server: its address and what it answered when asked. */
export const LocalServer = z.object({
  url: z.string(),
  /** The server's models, in its order; empty when it did not answer. */
  models: z.array(ModelId).max(MAX_LOCAL_MODELS),
  /** Why the server could not be asked, in words for the user. */
  error: z.string().nullable(),
});
export type LocalServer = z.infer<typeof LocalServer>;

export const AiMethods = {
  /** Which providers have a key. */
  'ai.providers': {
    params: NoParams,
    result: z.array(ProviderStatus),
  },
  /** Stores a provider's key, or removes it when `key` is null. */
  'ai.setKey': {
    params: z.object({ provider: KeyProviderId, key: ProviderKey.nullable() }),
    result: ProviderStatus,
  },
  /** The local model server's address, and the models it has right now. */
  'ai.localServer': {
    params: NoParams,
    result: LocalServer,
  },
  /** Stores the local model server's address, then asks it for its models. */
  'ai.setLocalServer': {
    params: z.object({ url: LocalServerUrl }),
    result: LocalServer,
  },
  /**
   * Starts a chat reply. Answers at once; the text then arrives as
   * `ai.delta` events and ends with one `ai.finished`, to this client only.
   */
  'ai.chat': {
    params: z.object({
      chatId: ChatId,
      provider: ProviderId,
      model: ModelId,
      system: z.string().max(MAX_CHAT_MESSAGE_CHARS).optional(),
      messages: z.array(ChatMessage).min(1).max(MAX_CHAT_MESSAGES),
      /** The open page. The model can read and edit it. */
      pageId: PageId.optional(),
    }),
    result: z.object({ chatId: ChatId }),
  },
  /** Stops a reply that is still streaming. */
  'ai.cancel': {
    params: z.object({ chatId: ChatId }),
    result: z.object({ cancelled: z.boolean() }),
  },
} as const;

/** Events for a chat reply, sent only to the client that asked. */
export const AiEvents = [
  z.object({
    type: z.literal('event'),
    event: z.literal('ai.delta'),
    data: z.object({ chatId: ChatId, text: z.string() }),
  }),
  /** Something the model did, such as editing the page. */
  z.object({
    type: z.literal('event'),
    event: z.literal('ai.note'),
    data: z.object({ chatId: ChatId, text: z.string() }),
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('ai.finished'),
    data: z.object({
      chatId: ChatId,
      /** Why the reply stopped early, in words for the user. */
      error: z.string().optional(),
      cancelled: z.boolean().optional(),
    }),
  }),
] as const;
