import type { Page } from '@ariadne/contracts';
import { getTableName, inArray } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { pages } from './db/schema.ts';
import { ListChanges } from './list-changes.ts';
import { toPage } from './page-rows.ts';

/**
 * Notes which pages each change to the tree touched. A page leaves the
 * tree when it goes to the trash, and the trash changes whenever a page
 * goes in, comes back or is deleted for good.
 */
export function pageListChanges(db: WorkspaceDb): ListChanges<Page> {
  const table = getTableName(pages);
  return new ListChanges<Page>(db.$client, {
    name: 'pages',
    rows: [{ table, column: pages.id.name }],
    marks: [
      {
        table,
        mark: 'trash',
        on: [`UPDATE OF ${pages.trashedAt.name}`, 'DELETE'],
      },
    ],
    load: (ids) => {
      const rows = db.select().from(pages).where(inArray(pages.id, ids)).all();
      const live = rows.filter((row) => row.trashedAt === null);
      const shown = new Set(live.map((row) => row.id));
      return {
        changed: live.map(toPage),
        removed: ids.filter((id) => !shown.has(id)),
      };
    },
  });
}
