import { z } from 'zod';
import { DailyDate } from './daily.ts';
import { NoParams } from './no-params.ts';
import { PageId, PageTitle } from './pages.ts';
import { ProjectId } from './projects.ts';

/*
 * Sample content: a small demo project with linked pages, tasks on a board,
 * a sprint and a daily note, so a new workspace can be tried before it is
 * filled. The host remembers what it made and removes all of it in one step.
 */

/** Where the sample content is, while the workspace has it. */
export const SampleContent = z.object({
  projectId: ProjectId,
  /** The page that walks through the sample; the place to open first. */
  startPageId: PageId,
});
export type SampleContent = z.infer<typeof SampleContent>;

export const SampleEvents = [
  /** The sample content was added or removed. */
  z.object({
    type: z.literal('event'),
    event: z.literal('sample.changed'),
    data: z.object({}),
  }),
] as const;

export const SampleMethods = {
  /** The sample content in the workspace, or null when there is none. */
  'sample.get': {
    params: NoParams,
    result: SampleContent.nullable(),
  },
  /**
   * Adds the sample content. `today` is the user's own day, which the
   * sprint and due dates start from; `dailyNote` is the day before, with
   * its title as the app writes it. While sample content is there already
   * (added from another window), answers with that instead.
   */
  'sample.add': {
    params: z.object({
      today: DailyDate,
      dailyNote: z.object({ date: DailyDate, title: PageTitle }),
    }),
    result: SampleContent,
  },
  /**
   * Deletes everything the sample added, for good, with any changes made to
   * it. Pages the user put inside sample pages move to the top level.
   */
  'sample.remove': {
    params: NoParams,
    result: z.object({ removed: z.boolean() }),
  },
} as const;
