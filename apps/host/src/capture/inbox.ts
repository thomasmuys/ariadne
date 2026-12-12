import { INBOX_TITLE, type Page } from '@ariadne/contracts';
import type { PageStore } from '../pages.ts';

/**
 * The Inbox of the workspace (`projectId` null) or of a project: its first
 * top-level page titled "Inbox" (any case), made at the end of its top
 * level if missing.
 */
export function inboxPage(
  pages: PageStore,
  all: readonly Page[],
  projectId: string | null,
): { page: Page; created: boolean } {
  const existing = all.find(
    (page) =>
      page.parentId === null &&
      page.projectId === projectId &&
      page.title.trim().toLowerCase() === INBOX_TITLE.toLowerCase(),
  );
  if (existing) return { page: existing, created: false };
  return {
    page: pages.create(null, INBOX_TITLE, undefined, projectId),
    created: true,
  };
}
