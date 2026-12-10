import { z } from 'zod';
import { LocalServerUrl, ModelId } from './models.ts';
import { NoParams } from './no-params.ts';

/**
 * The AI the host asks itself runs on the user's subscriptions through each
 * company's own signed-in tool (Claude Code today), or on a model server on
 * this computer. Ariadne never takes an API key.
 */

/** Most models listed from one local server. */
export const MAX_LOCAL_MODELS = 500;

/** The local model server: its address and what it answered when asked. */
export const LocalServer = z.object({
  url: z.string(),
  /** The server's models, in its order; empty when it did not answer. */
  models: z.array(ModelId).max(MAX_LOCAL_MODELS),
  /** Why the server could not be asked, in words for the user. */
  error: z.string().nullable(),
});
export type LocalServer = z.infer<typeof LocalServer>;

export const AiMethods = {
  /** The local model server's address, and the models it has right now. */
  'ai.localServer': {
    params: NoParams,
    result: LocalServer,
  },
  /** Stores the local model server's address, then asks it for its models. */
  'ai.setLocalServer': {
    params: z.object({ url: LocalServerUrl }),
    result: LocalServer,
  },
  /**
   * Whether this start removed API keys an older version had saved, so
   * Settings can say so once.
   */
  'ai.removedKeys': {
    params: NoParams,
    result: z.object({ removed: z.boolean() }),
  },
} as const;
