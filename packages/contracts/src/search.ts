import { z } from 'zod';
import { PageId, PageTitle } from './pages.ts';
import { TaskId, TaskKey, TaskTitle } from './tasks.ts';

/** A page or task found by what it is about rather than by its words. */
export const MeaningHit = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('page'),
    id: PageId,
    title: PageTitle,
    /** The passage that matched best, as plain text. */
    snippet: z.string(),
    /** How close in meaning, from 0 to 1. */
    score: z.number(),
  }),
  z.object({
    kind: z.literal('task'),
    id: TaskId,
    key: TaskKey,
    title: TaskTitle,
    snippet: z.string(),
    score: z.number(),
  }),
]);
export type MeaningHit = z.infer<typeof MeaningHit>;

/** Hits by meaning, and how far the host is with its index. */
export const MeaningResult = z.object({
  hits: z.array(MeaningHit),
  /**
   * `off`: no model, or it cannot run here. `preparing`: the model is
   * loading or downloading, so there are no hits yet. `indexing`: some
   * pages are not in the index yet. `failed`: the model could not load and
   * the host will try again later.
   */
  state: z.enum(['off', 'preparing', 'indexing', 'ready', 'failed']),
});
export type MeaningResult = z.infer<typeof MeaningResult>;

export const SearchMethods = {
  /** Pages and tasks whose content is close in meaning to `query`, best first. */
  'search.meaning': {
    params: z.object({
      query: z.string().max(500),
      limit: z.number().int().min(1).max(50).default(10),
    }),
    result: MeaningResult,
  },
} as const;
