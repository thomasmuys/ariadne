import { z } from 'zod';
import { AgentRun, RunId } from './runs.ts';

/* Send the new version and Dismiss, on a run whose project's instructions changed (#1073). */

export const AgentToldMethods = {
  /**
   * Sends a working run its project's instructions as they are now, as a
   * message, after they changed since it got them (or tells it they were
   * removed).
   */
  'runs.sendInstructions': {
    params: z.object({ id: RunId }),
    result: AgentRun,
  },
  /**
   * Stops offering to send instructions that changed to `digest` (null:
   * removed); a later change offers again.
   */
  'runs.dismissInstructions': {
    params: z.object({ id: RunId, digest: z.string().max(64).nullable() }),
    result: AgentRun,
  },
} as const;
