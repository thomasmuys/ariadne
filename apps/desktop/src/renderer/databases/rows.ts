import type { Page } from '@ariadne/contracts';

/**
 * A database's rows in their order: its subpages, by position, but for
 * its row templates (#914).
 */
export function rowsOf(databaseId: string, pages: readonly Page[]): Page[] {
  return pages
    .filter((page) => page.parentId === databaseId && !page.isTemplate)
    .sort((a, b) => a.position - b.position);
}

/** "3 rows", "1 row". */
export const rowCount = (count: number): string =>
  `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'}`;
