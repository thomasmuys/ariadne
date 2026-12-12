import { z } from 'zod';
import { RunId } from './runs.ts';

/** Zero keeps merged copies until the user removes them. */
export const CopyDays = z.number().int().min(0).max(3650);

export const WorkingCopy = z.object({
  id: RunId,
  title: z.string(),
  project: z.string().nullable(),
  branch: z.string(),
  path: z.string(),
  createdAt: z.iso.datetime(),
  bytes: z.number().nonnegative().nullable(),
  state: z.enum(['empty', 'merged', 'pushed', 'local']).nullable(),
  busy: z.boolean(),
  problem: z.string().nullable(),
});
export type WorkingCopy = z.infer<typeof WorkingCopy>;

/** Bound the disk walks even when a workspace has thousands of runs. */
export const COPY_PAGE_SIZE = 10;
export const CopyMethods = {
  'runs.workingCopies': {
    params: z.object({
      id: RunId.optional(),
      offset: z.number().int().nonnegative().optional(),
    }),
    result: z.object({
      copies: z.array(WorkingCopy),
      more: z.boolean(),
      days: CopyDays,
    }),
  },
  'runs.removeCopy': {
    params: z.object({ id: RunId, confirmLocal: z.boolean() }),
    result: z.object({ removed: RunId }),
  },
  'runs.setCopyDays': {
    params: z.object({ days: CopyDays }),
    result: z.object({ days: CopyDays }),
  },
} as const;
