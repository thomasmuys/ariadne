import { z } from 'zod';

/**
 * What Ariadne uses of the computer right now (#1088): memory and CPU,
 * per part, for the Status panel and Settings › Diagnostics. CPU is a
 * share of the whole computer, as Windows' Task Manager shows it.
 */

/** Memory in MB and CPU in percent of the whole computer, of one part. */
export const ResourcePart = z.object({
  memoryMb: z.number().nonnegative(),
  /** Since the reading before; null on the first reading. */
  cpuPercent: z.number().nonnegative().nullable(),
});
export type ResourcePart = z.infer<typeof ResourcePart>;

export const ResourceMethods = {
  /**
   * The host's own process (its folder-index thread included), and the
   * programs it started (agent runs, their tools and MCP servers, Git),
   * with how many there are.
   */
  'resources.now': {
    params: z.object({}).default({}),
    result: z.object({
      host: ResourcePart,
      /** Null where the system's process list could not be read. */
      programs: ResourcePart.extend({
        count: z.number().int().nonnegative(),
      }).nullable(),
    }),
  },
};
