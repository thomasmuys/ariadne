import { z } from 'zod';

/**
 * AI providers the host can call. `local` is a model server on the user's
 * own computer (Ollama, LM Studio): it needs an address, not a key, and its
 * models come from the server itself.
 */
export const ProviderId = z.enum(['anthropic', 'openai', 'google', 'local']);
export type ProviderId = z.infer<typeof ProviderId>;

/** The providers that take an API key. */
export const KeyProviderId = ProviderId.exclude(['local']);
export type KeyProviderId = z.infer<typeof KeyProviderId>;

/** A model name as the provider's API knows it. */
export const ModelId = z
  .string()
  // `@` and `:` pick a variant on local servers (`qwen3:8b`, `gemma@q4`).
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/, 'Not a model name')
  // Some providers put the name in the URL path.
  .refine(
    (name) => !name.includes('..') && !name.includes('//'),
    'Not a model name',
  );

/**
 * The models offered in the picker, best first. The first is each
 * provider's default. Other model names can still be typed in. A local
 * server lists its own models, so `local` has none here.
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
  { id: 'local', label: 'On this computer', models: [] },
];

/** Where Ollama serves its OpenAI-compatible API. */
export const DEFAULT_LOCAL_SERVER = 'http://localhost:11434/v1';

/**
 * A local model server's address: an http(s) URL without a user name,
 * password, query or fragment. The host adds `/models` and
 * `/chat/completions` to it.
 */
export const LocalServerUrl = z
  .string()
  .trim()
  .max(500)
  .refine((text) => {
    if (!URL.canParse(text)) return false;
    const url = new URL(text);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  }, 'Not a server address, like http://localhost:11434/v1')
  // One form, so the host never asks for `…/v1//models`.
  .transform((text) => text.replace(/\/+$/, ''));

/**
 * A provider and one of its models: what a project starts the AI panel and
 * chat with.
 */
export const AiChoice = z.object({ provider: ProviderId, model: ModelId });
export type AiChoice = z.infer<typeof AiChoice>;
