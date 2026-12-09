import { INBOX_TITLE } from '@ariadne/contracts';
import * as Y from 'yjs';
import { addText } from './page-edit.ts';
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
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, pages.load(page.id));
    const before = Y.encodeStateVector(doc);
    addText(doc, text, 'end');
    pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc, before));
  } finally {
    doc.destroy();
  }
  return { pageId: page.id, created: !existing };
}
