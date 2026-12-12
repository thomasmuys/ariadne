import {
  linkedDatabase,
  type PropertyOptions,
  type RelationTarget,
} from '@ariadne/contracts';
import { and, eq, getTableName, inArray, sql } from 'drizzle-orm';
import {
  pagePropertyValues,
  properties,
  taskPropertyValues,
} from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages, tasks } from '../db/schema.ts';
import { sliced } from '../page-rows.ts';

/*
 * Keeping rollups live (#1140): a rollup is worked out when its rows are
 * read, so when a related row changes (its values, its title, the trash)
 * the rows linking it must be read again. This finds them, so views hear
 * of those rows as changed too.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/**
 * What changed: values of a database's rows, pages (rows of any database
 * among them) or tasks. Null ids when too many changed to name.
 */
export type Related =
  | { to: 'database'; databaseId: string; ids: readonly string[] | null }
  | { to: 'pages' | 'tasks'; ids: readonly string[] | null };

/**
 * A rollup's relation: the database it is on (a database page's, or a
 * project's tasks', #1166) and what it links.
 */
interface Reach {
  databaseId: string;
  onTasks: boolean;
  relationId: string;
  target: RelationTarget;
}

/** Every relation some rollup reads through, read in two statements. */
function rolledRelations(tx: Reader): Reach[] {
  const rollups = tx
    .select({ options: properties.options })
    .from(properties)
    .where(eq(properties.type, 'rollup'))
    .all();
  const read = [
    ...new Set(
      rollups.flatMap(({ options }: { options: PropertyOptions }) =>
        options.rollup ? [options.rollup.relationId] : [],
      ),
    ),
  ];
  if (read.length === 0) return [];
  return sliced(read).flatMap((slice) =>
    tx
      .select()
      .from(properties)
      .where(
        and(inArray(properties.id, slice), eq(properties.type, 'relation')),
      )
      .all()
      .flatMap((row) => {
        const databaseId = row.databaseId ?? row.projectId;
        return databaseId && row.options.relation
          ? [
              {
                databaseId,
                onTasks: row.databaseId === null,
                relationId: row.id,
                target: row.options.relation,
              },
            ]
          : [];
      }),
  );
}

/** Whether a relation to `target` can link something `changed` names. */
function reaches(target: RelationTarget, changed: Related): boolean {
  switch (changed.to) {
    case 'database':
      return linkedDatabase(target) === changed.databaseId;
    case 'pages':
      // A renamed or trashed page may be a row of a database too.
      return target.to === 'database' || target.to === 'pages';
    case 'tasks':
      return target.to === 'tasks';
  }
}

/**
 * Rows, or tasks when `onTasks`, whose value for relation `relationId`
 * links one of `ids`.
 */
function linking(
  tx: Reader,
  { relationId, onTasks }: Reach,
  ids: readonly string[],
): string[] {
  const found = new Set<string>();
  const values = onTasks
    ? { table: taskPropertyValues, row: taskPropertyValues.taskId }
    : { table: pagePropertyValues, row: pagePropertyValues.pageId };
  const { value } = values.table;
  for (const slice of sliced(ids)) {
    for (const row of tx
      .select({ id: values.row })
      .from(values.table)
      .where(
        and(
          eq(values.table.propertyId, relationId),
          sql`json_valid(${value}) and exists (select 1 from json_each(${value}) where json_each.value in ${slice})`,
        ),
      )
      .all()) {
      found.add(row.id);
    }
  }
  return [...found];
}

/**
 * The rows whose rollups read what `changed` names, by database; null for
 * a database whose rows must all be read again (no ids were given).
 */
export function rollupsToRead(
  tx: Reader,
  changed: Related,
): Map<string, string[] | null> {
  const found = new Map<string, string[] | null>();
  if (changed.ids?.length === 0) return found;
  for (const reach of rolledRelations(tx)) {
    const { databaseId, target } = reach;
    if (!reaches(target, changed)) continue;
    if (changed.ids === null || found.get(databaseId) === null) {
      found.set(databaseId, null);
      continue;
    }
    const rows = linking(tx, reach, changed.ids);
    if (rows.length === 0) continue;
    found.set(databaseId, [
      ...new Set([...(found.get(databaseId) ?? []), ...rows]),
    ]);
  }
  return found;
}

/** Most ids one look names; more and every rollup over them is read again. */
const MAX_NOTED = 5_000;

/**
 * The writes that change what a rollup over pages or tasks reads, by table
 * and the column naming the page or task: a project's tasks' values too
 * (#1166).
 */
const WATCHED = {
  pages: [
    {
      table: getTableName(pages),
      row: 'id',
      writes: ['INSERT', 'DELETE', 'UPDATE OF title, trashed_at, parent_id'],
    },
  ],
  tasks: [
    {
      table: getTableName(tasks),
      row: 'id',
      writes: ['INSERT', 'DELETE', 'UPDATE OF title, project_id'],
    },
    {
      table: getTableName(taskPropertyValues),
      row: taskPropertyValues.taskId.name,
      writes: ['INSERT', 'DELETE', 'UPDATE'],
    },
  ],
} as const;

/**
 * Notes which pages or tasks were added, renamed, moved, trashed or put
 * back between two looks, whatever code wrote them. Temporary triggers in
 * this connection note them in the same transaction, as `ListChanges`
 * does, so nothing is stored. Each look takes them; null when there were
 * more than it names.
 */
export function changedIds(
  db: WorkspaceDb,
  kind: 'pages' | 'tasks',
): () => string[] | null {
  const sqlite = db.$client;
  const table = `temp.changed_rollup_${kind}`;
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY) WITHOUT ROWID`,
  );
  const note = (value: string) =>
    `INSERT INTO ${table} (id) SELECT ${value} ` +
    `WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ${value});`;
  sqlite.exec(
    WATCHED[kind]
      .flatMap(({ table: source, row, writes }) =>
        writes.map((write, at) => {
          const id = `${write === 'DELETE' ? 'old' : 'new'}.${row}`;
          return (
            `CREATE TEMP TRIGGER IF NOT EXISTS changed_rollup_${source}_${at} ` +
            `AFTER ${write} ON main.${source} BEGIN ${note(id)} END;`
          );
        }),
      )
      .join('\n'),
  );
  const select = sqlite
    .prepare<[number], string>(`SELECT id FROM ${table} LIMIT ?`)
    .pluck();
  const clear = sqlite.prepare(`DELETE FROM ${table}`);
  return () => {
    const ids = select.all(MAX_NOTED + 1);
    clear.run();
    return ids.length > MAX_NOTED ? null : ids;
  };
}
