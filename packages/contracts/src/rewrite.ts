import { z } from 'zod';
import { AiChoice } from './models.ts';
import { YjsUpdate } from './pages.ts';
import { ProjectId } from './projects.ts';

/**
 * Ask AI: the assistant rewrites text selected in a page or a task
 * description. The suggestion streams back as page content and changes
 * nothing until the user picks Replace or Insert below.
 */

/** The voices Change tone offers. */
export const REWRITE_TONES = [
  'professional',
  'casual',
  'friendly',
  'confident',
] as const;
export const RewriteTone = z.enum(REWRITE_TONES);
export type RewriteTone = z.infer<typeof RewriteTone>;

/** A language to translate to, as the user names it (`Dutch`, `日本語`). */
export const RewriteLanguage = z
  .string()
  .trim()
  .min(1)
  .max(40)
  // Letters, spaces and a few marks: a name, not a second instruction.
  .regex(/^[\p{L}\p{M}][\p{L}\p{M} ()'-]*$/u, 'Not a language name');

/** Longest instruction of the user's own, in characters. */
export const MAX_REWRITE_INSTRUCTION_CHARS = 2_000;

/** What the assistant does with the selected text. */
export const RewriteAsk = z.discriminatedUnion('action', [
  z.object({
    action: z.enum(['improve', 'fix', 'shorter', 'longer', 'simplify']),
  }),
  /** **Tidy memory**: a project's whole Memory page, made shorter (#1076). */
  z.object({ action: z.literal('tidyMemory') }),
  z.object({ action: z.literal('tone'), tone: RewriteTone }),
  z.object({ action: z.literal('translate'), language: RewriteLanguage }),
  z.object({
    action: z.literal('custom'),
    instruction: z.string().trim().min(1).max(MAX_REWRITE_INSTRUCTION_CHARS),
  }),
]);
export type RewriteAsk = z.infer<typeof RewriteAsk>;

export const RewriteId = z.uuid();
export type RewriteId = z.infer<typeof RewriteId>;

/** Most selected text the assistant takes, in characters of Markdown. */
export const MAX_REWRITE_CHARS = 20_000;

/** Most text from either side of the selection sent along for context. */
export const MAX_REWRITE_CONTEXT_CHARS = 2_000;

export const RewriteMethods = {
  /**
   * Starts a rewrite. The suggestion arrives as `rewrite.progress` events
   * and ends with `rewrite.done`; the answer comes at once.
   */
  'rewrite.start': {
    params: z.object({
      /** Chosen by the client, so it can tell its events apart. */
      id: RewriteId,
      ask: RewriteAsk,
      /** The selected content, as a Yjs update of a page's content. */
      selection: YjsUpdate,
      /** Plain text around the selection, so the rewrite fits in. */
      before: z.string().max(MAX_REWRITE_CONTEXT_CHARS).default(''),
      after: z.string().max(MAX_REWRITE_CONTEXT_CHARS).default(''),
      /**
       * An earlier suggestion that `ask` changes further (a follow-up such
       * as "make it warmer"), as a Yjs update like `selection`.
       */
      draft: YjsUpdate.optional(),
      /** The model: the project's, or the one Settings › AI picked. */
      ai: AiChoice,
      /** Whose sign-in the model uses: that project's identity. */
      projectId: ProjectId.nullable().default(null),
    }),
    result: z.object({ id: RewriteId }),
  },
  /** Stops a rewrite on its way; does nothing once it is done. */
  'rewrite.stop': {
    params: z.object({ id: RewriteId }),
    result: z.object({ stopped: z.boolean() }),
  },
} as const;

export const RewriteEvents = [
  /** The suggestion so far, as a Yjs update of a page's content. */
  z.object({
    type: z.literal('event'),
    event: z.literal('rewrite.progress'),
    data: z.object({ id: RewriteId, content: YjsUpdate }),
  }),
  /**
   * The rewrite ended: the whole suggestion, or why there is none in words
   * for the user. A stopped rewrite ends with neither.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('rewrite.done'),
    data: z.object({
      id: RewriteId,
      content: YjsUpdate.nullable(),
      error: z.string().nullable(),
    }),
  }),
] as const;
