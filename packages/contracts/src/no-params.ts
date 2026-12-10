import { z } from 'zod';

/** Params for methods that take none. Generic clients often send `{}` or `null`. */
export const NoParams = z
  .union([z.undefined(), z.null(), z.object({}).strict()])
  .transform(() => undefined);
