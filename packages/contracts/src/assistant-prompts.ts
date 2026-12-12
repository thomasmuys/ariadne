import { z } from 'zod';
import { AssistantChoice, ConversationText } from './conversations.ts';
import { NoParams } from './no-params.ts';
import { PromptName } from './prompts.ts';

/** Even 50 full-length questions with JSON escapes fit in one host message. */
export const MAX_ASSISTANT_PROMPTS = 50;
export const PROMPT_CURSOR = '{cursor}';

export const AssistantPromptText = ConversationText.refine(
  (text) =>
    text.replace(PROMPT_CURSOR, '').trim().length > 0 &&
    text.indexOf(PROMPT_CURSOR) === text.lastIndexOf(PROMPT_CURSOR),
  'Write a question with at most one {cursor} mark.',
);

const fields = z.object({
  name: PromptName,
  text: AssistantPromptText,
  ai: AssistantChoice.nullable(),
});

// A stale dialog must never overwrite a change made in another window.
const target = z.object({ id: z.uuid(), revision: z.uuid() });
const AssistantPrompt = fields.extend(target.shape);
export type AssistantPrompt = z.infer<typeof AssistantPrompt>;
export const AssistantPrompts = z
  .array(AssistantPrompt)
  .max(MAX_ASSISTANT_PROMPTS);
const change = z.discriminatedUnion('kind', [
  fields.extend({
    kind: z.literal('add'),
    at: z.int().min(0).max(MAX_ASSISTANT_PROMPTS).optional(),
  }),
  AssistantPrompt.extend({ kind: z.literal('edit') }),
  target.extend({ kind: z.literal('delete') }),
  target.extend({
    kind: z.literal('move'),
    step: z.union([z.literal(-1), z.literal(1)]),
  }),
]);

export const AssistantPromptMethods = {
  'assistantPrompts.list': { params: NoParams, result: AssistantPrompts },
  'assistantPrompts.change': { params: change, result: z.null() },
} as const;

export const AssistantPromptsChanged = z.object({
  type: z.literal('event'),
  event: z.literal('assistantPrompts.changed'),
  data: AssistantPrompts,
});
