import { z } from 'zod';
import { PageId } from './pages.ts';

/** AI providers the host can call. */
export const ProviderId = z.enum(['anthropic', 'openai', 'google']);
export type ProviderId = z.infer<typeof ProviderId>;

/** A model name as the provider's API knows it. */
export const ModelId = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/, 'Not a model name')
  // Some providers put the name in the URL path.
  .refine(
    (name) => !name.includes('..') && !name.includes('//'),
    'Not a model name',
  );

/**
 * The models offered in the picker, best first. The first is each
 * provider's default. Other model names can still be typed in.
 */
export const PROVIDERS: readonly {
  id: ProviderId;
  label: string;
  models: readonly { id: string; label: string }[];
}[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    models: [
      { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    ],
  },
  {
    id: 'google',
    label: 'Google',
    models: [
      { id: 'gemini-4-argon', label: 'Gemini 4 Argon' },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    ],
  },
];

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
  id: ProviderId,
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

export const AiMethods = {
  /** Which providers have a key. */
  'ai.providers': {
    params: z
      .union([z.undefined(), z.null(), z.object({}).strict()])
      .transform(() => undefined),
    result: z.array(ProviderStatus),
  },
  /** Stores a provider's key, or removes it when `key` is null. */
  'ai.setKey': {
    params: z.object({ provider: ProviderId, key: ProviderKey.nullable() }),
    result: ProviderStatus,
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
