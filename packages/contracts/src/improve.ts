import { z } from 'zod';
import { NoParams } from './no-params.ts';
import { FolderPath, ProjectId } from './projects.ts';
import { RunHarness } from './connection-ids.ts';
import { AgentRun } from './runs.ts';
import { Task } from './tasks.ts';

/** Longest improvement idea; the run's prompt adds its instructions to it. */
export const MAX_IMPROVE_IDEA_CHARS = 20_000;

/**
 * Where Ariadne's own source is: the built-in Ariadne project and the folder
 * of the user's clone it links. Both null until the user chooses a folder,
 * and again once the project or that folder is gone.
 */
export const ImproveStatus = z.object({
  projectId: ProjectId.nullable(),
  folder: z.string().nullable(),
});
export type ImproveStatus = z.infer<typeof ImproveStatus>;

export const ImproveMethods = {
  /** The Ariadne project and its source folder, if chosen. */
  'improve.status': { params: NoParams, result: ImproveStatus },
  /**
   * Chooses the clone of Ariadne's source that runs improve. Makes the
   * Ariadne project the first time, or links it to the new folder, and
   * brings its docs in as pages.
   */
  'improve.setFolder': {
    params: z.object({ path: FolderPath }),
    result: ImproveStatus,
  },
  /**
   * Files an improvement idea as a task in the Ariadne project and queues a
   * run on it, which works on a branch of its own and ends in a review.
   */
  'improve.start': {
    params: z.object({
      idea: z.string().trim().min(1).max(MAX_IMPROVE_IDEA_CHARS),
      harness: RunHarness.default('claude'),
    }),
    result: z.object({ task: Task, run: AgentRun }),
  },
} as const;
