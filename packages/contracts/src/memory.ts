import { z } from 'zod';
import { Page } from './pages.ts';
import { MemoryScope } from './project-memory.ts';

/**
 * Memory: facts and preferences the AI keeps in mind in every chat. They
 * live on an ordinary page, "Memory", that the user reads and edits. The AI
 * only suggests additions; each is saved once the user says so.
 */

/** The Memory page's title when the host makes it. */
export const MEMORY_TITLE = 'Memory';

/** Longest fact the AI may suggest remembering, in characters. */
export const MAX_MEMORY_FACT_CHARS = 500;

/** A fact a reply suggested remembering, and what the user did with it. */
export const MemorySuggestion = z.object({
  text: z.string().max(MAX_MEMORY_FACT_CHARS),
  /** `suggested` until the user saves it to the Memory page or dismisses it. */
  status: z.enum(['suggested', 'saved', 'dismissed']),
  /**
   * In a project's chat: where the reply suggested keeping it until the
   * user answers, then where it was saved. Missing outside projects and in
   * replies from before, which go to the user's own Memory page.
   */
  scope: MemoryScope.optional(),
});
export type MemorySuggestion = z.infer<typeof MemorySuggestion>;

export const MemoryMethods = {
  /** The Memory page, made first if there is none. */
  'memory.open': {
    params: z.object({}).default({}),
    result: Page,
  },
} as const;
