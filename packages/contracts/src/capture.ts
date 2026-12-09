import { z } from 'zod';
import { PageId } from './pages.ts';

/** Title of the page quick capture adds notes to. */
export const INBOX_TITLE = 'Inbox';

export const CaptureMethods = {
  /**
   * Adds text to the end of the top-level Inbox page, one paragraph per line,
   * creating that page first if there is none.
   */
  'inbox.add': {
    params: z.object({ text: z.string().trim().min(1).max(10_000) }),
    result: z.object({ pageId: PageId, created: z.boolean() }),
  },
} as const;
