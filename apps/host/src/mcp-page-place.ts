import type { Project } from '@ariadne/contracts';
import { projectName } from './mcp-projects.ts';
import type { PageStore } from './pages.ts';

/**
 * Where a page is, as the store has it now, for answers that confirm a
 * change: the model reads this rather than assume its request was followed.
 */
export function placeOf(
  pages: PageStore,
  id: string,
  project: (id: string) => Project | undefined,
): string {
  const all = pages.list();
  const page = all.find((p) => p.id === id);
  if (!page) return 'nowhere: it is gone';
  if (page.parentId !== null) {
    const parent = all.find((p) => p.id === page.parentId);
    const title = parent?.title || 'Untitled';
    return pages.databases.is(page.parentId)
      ? `as a row of the database “${title}” (id: ${page.parentId})`
      : `inside “${title}” (id: ${page.parentId})`;
  }
  const home = page.projectId === null ? undefined : project(page.projectId);
  return home
    ? `at the top level of ${projectName(home)}`
    : 'at the top level of the workspace';
}
