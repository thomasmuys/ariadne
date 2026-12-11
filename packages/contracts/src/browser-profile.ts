import { z } from 'zod';

/**
 * A browser profile's id: the default's, agents', or `p-` and a random part.
 * Alone in its file, so identities can name one without importing what
 * history imports.
 */
export const BrowserProfileId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
