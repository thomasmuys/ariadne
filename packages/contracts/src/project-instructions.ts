import { z } from 'zod';
import { Page, PageId } from './pages.ts';
import { ProjectId } from './projects.ts';

/*
 * A project's instructions: how work is done in it, written once on an
 * ordinary page, "Instructions", that every chat and every agent run in the
 * project follows (epic #896).
 */

/** The Instructions page's title when the host makes it. */
export const INSTRUCTIONS_TITLE = 'Instructions';

/** The headings a new Instructions page starts with, each over an empty line. */
export const INSTRUCTIONS_HEADINGS = [
  'What this project is',
  'How to work',
  'What to avoid',
] as const;

/**
 * Past this many characters the page header's counter turns amber: longer
 * instructions cost tokens in every chat and run, and agents follow a short
 * page better.
 */
export const ADVISED_INSTRUCTIONS_CHARS = 8_000;

/** Most of the instructions any chat or run gets, in UTF-8 bytes (32 KB). */
export const MAX_INSTRUCTIONS_BYTES = 32 * 1024;

/**
 * How long instructions are, as the page header's counter says it:
 * - `ok`: within the advised size.
 * - `long`: past `ADVISED_INSTRUCTIONS_CHARS`, sent whole.
 * - `cut`: past `MAX_INSTRUCTIONS_BYTES`, so chats and runs get only the
 *   start.
 */
export type InstructionsLevel = 'ok' | 'long' | 'cut';

/** Whether a Markdown line is a heading or blank, with nothing to follow. */
const bare = (line: string) => /^\s*(#{1,6}(\s.*)?)?$/.test(line);

/**
 * Whether Markdown instructions say anything: the starter template's
 * headings alone, or an empty page, send nothing.
 */
export const saysSomething = (markdown: string): boolean =>
  markdown.split('\n').some((line) => !bare(line));

/** How `markdown` measures against the limits. */
export function instructionsLevel(markdown: string): InstructionsLevel {
  if (new TextEncoder().encode(markdown).length > MAX_INSTRUCTIONS_BYTES)
    return 'cut';
  return [...markdown].length > ADVISED_INSTRUCTIONS_CHARS ? 'long' : 'ok';
}

/**
 * `markdown` cut to `max` UTF-8 bytes (`MAX_INSTRUCTIONS_BYTES` unless
 * given) at a character's end, and whether it was cut.
 */
export function cutInstructions(
  markdown: string,
  max: number = MAX_INSTRUCTIONS_BYTES,
): {
  text: string;
  cut: boolean;
} {
  const bytes = new TextEncoder().encode(markdown);
  if (bytes.length <= max) return { text: markdown, cut: false };
  // Step back off a character's continuation bytes (10xxxxxx).
  let end = Math.max(0, max);
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { text: new TextDecoder().decode(bytes.subarray(0, end)), cut: true };
}

/**
 * A project's instructions as the app shows them: the page, if there is
 * one that is not in the trash, and its size as chats and runs read it.
 */
export const ProjectInstructions = z.object({
  projectId: ProjectId,
  pageId: PageId.nullable(),
  /** Characters of Markdown chats and runs get, before any cut. */
  chars: z.number().int().nonnegative(),
  level: z.enum(['ok', 'long', 'cut']),
  /**
   * False for no page, an empty one, the template's headings alone, or
   * when `fileOnly`.
   */
  followed: z.boolean(),
  /**
   * The user chose to use the repository's file only (after saving the
   * instructions into its `AGENTS.md`): the page is not sent.
   */
  fileOnly: z.boolean(),
  /**
   * A fingerprint of what chats and runs get now, null when nothing is
   * followed: runs compare it with what they got (`Told`).
   */
  digest: z.string().max(64).nullable(),
});
export type ProjectInstructions = z.infer<typeof ProjectInstructions>;

export const ProjectInstructionsMethods = {
  /** A project's instructions page and size, as chats and runs read them. */
  'projects.instructions': {
    params: z.object({ projectId: ProjectId }),
    result: ProjectInstructions,
  },
  /**
   * The project's Instructions page, made first with the starter headings
   * if there is none (or it is in the trash).
   */
  'projects.openInstructions': {
    params: z.object({ projectId: ProjectId }),
    result: Page,
  },
} as const;

/** Events the host pushes about instructions. */
export const ProjectInstructionsEvents = [
  /**
   * A project's instructions changed: written to, made, renamed, trashed
   * or restored. Every client hears it, so counters and tiles in other
   * windows follow.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('projects.instructions'),
    data: ProjectInstructions,
  }),
] as const;
