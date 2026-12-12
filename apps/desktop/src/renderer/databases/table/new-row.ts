import type { Page, Property, PropertyValue } from '@ariadne/contracts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from './database-table.ts';

/**
 * Adds a row at the end of `database` holding `values` (a board group's or
 * a day's), its title ready to type: in its cell, or beside the cards.
 */
export async function addRow(
  shell: Shell,
  table: DatabaseTable,
  database: Page,
  values: readonly [Property, PropertyValue][] = [],
): Promise<void> {
  const row = await shell.api.call('pages.create', { parentId: database.id });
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
