import { z } from 'zod';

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

/**
 * A provider and one of its models: what a project starts the AI panel and
 * chat with.
 */
export const AiChoice = z.object({ provider: ProviderId, model: ModelId });
export type AiChoice = z.infer<typeof AiChoice>;
