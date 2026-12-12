import type { Page } from '@ariadne/contracts';
import type { Shell } from '../../shell.ts';

/**
 * Saves view `viewId` of `database` as a CSV file (#914): the rows its
 * filters keep, in its order, with its shown columns.
 */
export async function exportCsv(
  shell: Shell,
  database: Page,
  viewId: string | undefined,
): Promise<void> {
  // The host writes what it has stored: send the last edits first.
  if (!(await shell.saveAll())) {
    throw new Error('Could not save your changes; try again in a moment.');
  }
  const file = await shell.api.call('databases.exportCsv', {
    databaseId: database.id,
    ...(viewId ? { viewId } : {}),
  });
  if (await shell.api.saveCsv(file)) {
    shell.showNotice(`Exported ${file.fileName}.`);
  }
}
