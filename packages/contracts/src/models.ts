import { z } from 'zod';

/**
 * Who answers when the app asks an AI, as the connection (`ConnectionId`)
 * the model comes through: `claude` is the user's Claude subscription
 * through their own signed-in Claude Code, and `local` a model server on
 * the user's own computer (Ollama, LM Studio), whose models come from the
 * server itself. Ariadne never takes an API key: each subscription is
 * reached through its company's own signed-in tool.
 */
export const ProviderId = z.enum(['claude', 'local']);
export type ProviderId = z.infer<typeof ProviderId>;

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
 * Claude's models when Claude Code can't list its own (not installed,
 * offline, too old): the current family, Claude Code's default first. Each
 * picker otherwise shows what the user's own Claude Code lists
 * (`runs.models` for `claude`), so this only needs updating when a new
 * family ships.
 */
export const CLAUDE_MODELS: readonly { id: string; label: string }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
];

/**
 * The providers the pickers offer, and the models they show before Claude
 * Code has listed its own, best first. The first is each provider's
 * default. A local server lists its own models, so `local` has none here.
 * A provider is shown by its connection's name.
 */
export const PROVIDERS: readonly {
  id: ProviderId;
  models: readonly { id: string; label: string }[];
}[] = [
  { id: 'claude', models: CLAUDE_MODELS },
  { id: 'local', models: [] },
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
