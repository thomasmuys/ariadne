import type { Page } from '@ariadne/contracts';
import type { Shell } from '../shell.ts';

/** Server pages, with titles the user is still typing kept over the stored ones. */
export function withLocalTitle(shell: Shell, page: Page): Page {
  const title = shell.pendingRenames.get(page.id);
  return title === undefined ? page : { ...page, title };
}
