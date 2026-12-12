import type { DatabaseRow, DatabaseTable } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { PageError, type Tx } from '../page-rows.ts';
import { liveRows } from './live-rows.ts';
import { showLinks } from './relations.ts';
import { showComputed } from './formulas.ts';
import { giveIds, propertiesOf } from './row-values.ts';
import { databasesAmong } from './store.ts';

/*
 * A database's rows with their values, for views and agents (#995): read
 * whole in a few statements, then filtered, sorted and totalled by the
 * rules in `@ariadne/database`, the same the app applies.
 */

function checkDatabase(tx: Tx, id: string): void {
  if (!databasesAmong(tx, [id]).has(id)) {
    throw new PageError('That page is not a database.');
  }
}

/** Database `id`'s properties and live rows, each row's ID given. */
export function readTable(db: WorkspaceDb, id: string): DatabaseTable {
  return db.transaction((tx) => {
    checkDatabase(tx, id);
    giveIds(tx, id);
    const properties = propertiesOf(tx, id);
    const rows = liveRows(tx, id);
    showLinks(tx, properties, rows);
    showComputed(tx, properties, rows);
    return { properties, rows };
  });
}

/**
 * The rows among `ids` that are live rows of database `id`, with their
 * values, in the database's order: what a view reads again after a change
 * names them. A row trashed or moved out meanwhile is left out.
 */
export function readRows(
  db: WorkspaceDb,
  id: string,
  ids: readonly string[],
): DatabaseRow[] {
  return db.transaction((tx) => {
    checkDatabase(tx, id);
    // A new row gets its ID here as it does in a whole read, but the whole
    // database is read only when one of these rows lacks it.
    const rows = liveRows(tx, id, ids);
    const properties = propertiesOf(tx, id);
    const numbered = properties.filter((p) => p.type === 'id');
    const lacking = rows.some((row) =>
      numbered.some((p) => row.values[p.id] === undefined),
    );
    const read = lacking && giveIds(tx, id) ? liveRows(tx, id, ids) : rows;
    showLinks(tx, properties, read);
    showComputed(tx, properties, read);
    return read;
  });
}
