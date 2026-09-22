import type { ContentRead } from '../domain/content.ts';
import type { ItemId } from '../domain/identity.ts';
/** Internal persistence port, not an authorization boundary or adapter API. */
export interface ContentReader {
  find(id: ItemId): ContentRead | undefined;
}
