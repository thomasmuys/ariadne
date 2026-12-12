import type { Shell } from '../shell.ts';
import { CsvImportDialog } from './csv/import-dialog.ts';
import { openMade } from './open-made.ts';

/*
 * Import CSV (#914): pick a file, choose its columns' types in the dialog,
 * and open the new database, with Undo.
 */

let dialog: CsvImportDialog | undefined;

/** The one import dialog of the window, made when first needed. */
function importDialog(): CsvImportDialog {
  if (!dialog) {
    dialog = new CsvImportDialog();
    document.body.append(dialog.element);
  }
  return dialog;
}

/**
 * Asks for a CSV file and shows its columns; Import makes the database at
 * the top of the pages (in the project shown) and opens it.
 */
export async function importCsv(shell: Shell): Promise<void> {
  const file = await shell.api.openCsv();
  if (!file) return;
  const preview = await shell.api.call('databases.previewCsv', {
    text: file.text,
  });
  importDialog().open(file.name, preview, async ({ title, types }) => {
    const made = await shell.api.call('databases.importCsv', {
      text: file.text,
      title: title || file.name,
      parentId: null,
      projectId: shell.selectedProject ?? null,
      types,
    });
    const emptied =
      made.emptied > 0
        ? made.emptied === 1
          ? ' 1 value didn’t fit its column’s type and was left empty.'
          : ` ${made.emptied.toLocaleString('en-US')} values didn’t fit their column’s type and were left empty.`
        : '';
    const { database, rows } = made;
    await openMade(
      shell,
      database,
      `Imported “${database.title}” with ${rows.toLocaleString('en-US')} ${rows === 1 ? 'row' : 'rows'}.${emptied}`,
      `Undo importing ${database.title}`,
    );
  });
}
