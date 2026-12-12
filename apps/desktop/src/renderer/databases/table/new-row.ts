import type { Page, Property, PropertyValue } from '@ariadne/contracts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from './database-table.ts';

/**
 * Adds a row at the end of `database` holding `values` (a board group's or
 * a day's) over what `template` gives it (the default template when left
 * out, none for null; #914), its title ready to type: in its cell, or
 * beside the cards.
 */
export async function addRow(
  shell: Shell,
  table: DatabaseTable,
  database: Page,
  {
    values = [],
    template,
  }: {
    values?: readonly [Property, PropertyValue][] | undefined;
    template?: string | null | undefined;
  } = {},
): Promise<void> {
  // The host copies the template as stored: send its last edits first.
  if (!(await shell.saveAll())) {
    throw new Error('Could not save your changes; try again in a moment.');
  }
  const row = await shell.api.call('databases.newRow', {
    databaseId: database.id,
    ...(template === undefined ? {} : { template }),
  });
  // The host's change event may have listed it already.
  if (!shell.pages.some((p) => p.id === row.id)) shell.pages.push(row);
  shell.renderTree();
  table.focus(row.id);
  // Shown in its group or on its day at once, as the host stores them.
  table.layouts.store(row.id, values);
  if (!table.layouts.shown) return table.act({ kind: 'edit' });
  table.peek.show(row.id);
  table.peek.focus();
}
