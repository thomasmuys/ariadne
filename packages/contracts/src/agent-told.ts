import { z } from 'zod';
import { PageId, PageVersionId } from './pages.ts';

/*
 * What an agent was told: the project's context a run or a chat reply got
 * (epic #896, part #1073), so when an agent did not follow a rule the user
 * can see whether it had it.
 */

/** A page an agent got, as it was then. */
export const ToldPage = z.object({
  pageId: PageId,
  /**
   * The page's saved version it got, which History opens; null when the
   * page had no version to keep (an empty page).
   */
  versionId: PageVersionId.nullable(),
  /** When that version was saved. */
  versionAt: z.iso.datetime().nullable(),
  /** Characters of Markdown it got, before any cut. */
  chars: z.number().int().nonnegative(),
  /** Only the start fit. */
  cut: z.boolean(),
});
export type ToldPage = z.infer<typeof ToldPage>;

/** The project's instructions an agent got, and their fingerprint. */
export const ToldInstructions = ToldPage.extend({
  /** `ProjectInstructions.digest` of what it got: a change shows as another. */
  digest: z.string().max(64),
});
export type ToldInstructions = z.infer<typeof ToldInstructions>;

/**
 * The project's shared folder as a run's agent got it (#1181):
 * - `sent`: it was told the path and may read and write there.
 * - `missing`: the folder was not there, so it started without it.
 * - `cloud`: a cloud run can't reach a folder on this computer.
 */
export const ToldSharedFolder = z.object({
  path: z.string().min(1).max(4096),
  state: z.enum(['sent', 'missing', 'cloud']),
});
export type ToldSharedFolder = z.infer<typeof ToldSharedFolder>;

/** Most repository instruction files listed. */
export const MAX_TOLD_FILES = 20;

/** What a run's agent or a chat reply was told, as last told. */
export const Told = z.object({
  /** When it was told: the run's start, its last resume, or the reply. */
  at: z.iso.datetime(),
  /** The project's Instructions page, or null when it had none to follow. */
  instructions: ToldInstructions.nullable(),
  /** The user's own Memory page, or null when none was sent. */
  memory: ToldPage.nullable(),
  /**
   * The project's Memory page, or null when none was sent; missing in
   * records from before it was kept.
   */
  projectMemory: ToldPage.nullable().optional(),
  /**
   * Instruction files in the repository (`CLAUDE.md`, `AGENTS.md`): for a
   * run those its agent reads on its own, as paths from the repository's
   * top, from the top down; for a chat reply those it was sent, after the
   * repository's name when the project has several.
   */
  files: z.array(z.string().max(1000)).max(MAX_TOLD_FILES),
  /** Partial files by position in files, with the character count sent to chat. */
  cutFiles: z
    .array(
      z.object({
        index: z.number().int().min(0).lt(MAX_TOLD_FILES),
        chars: z.number().int().nonnegative(),
      }),
    )
    .max(MAX_TOLD_FILES)
    .optional(),
  /**
   * A chat reply's repositories whose files did not fit in its limit, by
   * name; missing in records from before.
   */
  leftOut: z.array(z.string().max(300)).max(MAX_TOLD_FILES).optional(),
  /**
   * The project's shared folder; null or missing when the project has
   * none, for chat replies, and in records from before.
   */
  sharedFolder: ToldSharedFolder.nullable().optional(),
});
export type Told = z.infer<typeof Told>;

/** The key a dismissal keeps for `digest`: `''` for instructions removed. */
export const toldKey = (digest: string | null): string => digest ?? '';

/**
 * Whether working run `run` got other instructions than its project's now
 * (`now`, their digest, null for none), dismissed or not: it can be sent
 * them. False for runs from before this was recorded and runs not working.
 */
export function instructionsDiffer(
  run: { told: Told | null; status: string },
  now: string | null,
): boolean {
  if (!run.told) return false;
  const working =
    run.status === 'running' ||
    run.status === 'waiting' ||
    run.status === 'cloud';
  return working && (run.told.instructions?.digest ?? null) !== now;
}

/**
 * Whether the project's instructions are no longer what a working run got
 * and the user has not dismissed this change: `now` is the project's
 * current `digest`, null for none. Runs that stopped working pick the new
 * version up with their next reply, so they are left alone.
 */
export function instructionsChanged(
  run: {
    told: Told | null;
    toldDismissed: string | null;
    status: string;
  },
  now: string | null,
): boolean {
  return instructionsDiffer(run, now) && run.toldDismissed !== toldKey(now);
}
