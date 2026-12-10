import { INBOX_TITLE } from '@ariadne/contracts';
import type { HostContext, HostFeature } from './host-feature.ts';
import { addText, editPage } from './page-edit.ts';
import type { PageStore } from './pages.ts';

/**
 * Adds captured text to the end of the Inbox: the first top-level page
 * titled "Inbox" (any case), created at the end of the top level if missing.
 *
 * Changes carry no origin, so the host tells every client, the one that
 * captured included: the desktop's windows share its connection.
 */
export function addToInbox(
  pages: PageStore,
  text: string,
): { pageId: string; created: boolean } {
  const existing = pages
    .list()
    .find(
      (page) =>
        page.parentId === null &&
        page.title.trim().toLowerCase() === INBOX_TITLE.toLowerCase(),
    );
  const page = existing ?? pages.create(null, INBOX_TITLE);
  editPage(pages, page.id, (doc) => addText(doc, text, 'end'));
  return { pageId: page.id, created: !existing };
}

/** Quick capture's Inbox page. */
export function inboxFeature({
  workspace: { pages },
}: HostContext): HostFeature<'inbox.add'> {
  return { handlers: { 'inbox.add': ({ text }) => addToInbox(pages, text) } };
}
