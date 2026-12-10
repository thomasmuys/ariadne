import { z } from 'zod';
import { NoParams } from './no-params.ts';
import { ProjectId } from './projects.ts';
import { RunPrompt } from './runs.ts';

/**
 * Saved prompts: what to do in a run, kept under a name to use again in New
 * run, a schedule or a task's run. One belongs to a project, or to all of
 * them when `projectId` is null.
 */

export const SavedPromptId = z.uuid();
export type SavedPromptId = z.infer<typeof SavedPromptId>;

/** Most prompts the workspace keeps. */
export const MAX_SAVED_PROMPTS = 200;

/** Longest name a prompt can have. */
export const MAX_PROMPT_NAME_CHARS = 80;

export const PromptName = z
  .string()
  // Capped before the text is cleaned, like any untrusted input.
  .max(1000, 'Give the prompt a shorter name.')
  .transform((text) => text.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1, 'Give the prompt a name.')
      .max(MAX_PROMPT_NAME_CHARS, 'Give the prompt a shorter name.'),
  );

export const SavedPrompt = z.object({
  id: SavedPromptId,
  name: z.string(),
  prompt: z.string(),
  /** The project it is offered in; null for every project. */
  projectId: ProjectId.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SavedPrompt = z.infer<typeof SavedPrompt>;

export const PromptMethods = {
  /** Every saved prompt, by name. */
  'prompts.list': { params: NoParams, result: z.array(SavedPrompt) },
  /** Keeps a prompt under a name, unique among those offered in the same place. */
  'prompts.create': {
    params: z.object({
      name: PromptName,
      prompt: RunPrompt,
      projectId: ProjectId.nullable(),
    }),
    result: SavedPrompt,
  },
  /** Gives a prompt another name. */
  'prompts.rename': {
    params: z.object({ id: SavedPromptId, name: PromptName }),
    result: SavedPrompt,
  },
  /** Deletes a prompt. Runs and schedules that used its text keep it. */
  'prompts.delete': {
    params: z.object({ id: SavedPromptId }),
    result: z.null(),
  },
} as const;

/** Events the host pushes about saved prompts. */
export const PromptEvents = [
  /** A prompt was saved, renamed or deleted. To every client. */
  z.object({
    type: z.literal('event'),
    event: z.literal('prompts.changed'),
    data: z.object({}),
  }),
] as const;
