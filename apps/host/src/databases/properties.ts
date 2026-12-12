import {
  DATABASE_FULL_TEXT,
  FieldChoiceName,
  hasChoices,
  isEmptyValue,
  isLinkType,
  isSetByAriadne,
  MAX_DATABASE_PROPERTIES,
  MAX_PROPERTY_CHOICES,
  nextChoiceColor,
  type Property,
  type PropertyChoice,
  type PropertyOptions,
  type PropertyType,
  type PropertyValue,
  type RelationInput,
  type RollupInput,
  type RowAuthor,
  type RowProperties,
  type RowValueBefore,
  type RpcParams,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { properties } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { authorOf } from '../origins.ts';
import { now, PageError, requireLive, type Tx } from '../page-rows.ts';
import {
  findProperty,
  inputValue,
  missingChoices,
  sameName,
  type InputChange,
} from './row-input.ts';
import {
  databaseOf,
  databaseOfRows,
  type RowsWritten,
  giveIds,
  liveRowIds,
  propertiesOf,
  readRowsOf,
  requireProperty,
  valuesOf,
  writeRows,
  type RowChange,
} from './row-values.ts';
import { linkInput } from './link-input.ts';
import { newRelation } from './relation-pairs.ts';
import { formulaOptions } from './formulas.ts';
import { rollupOptions } from './rollups.ts';
import { writeLinks } from './row-links.ts';
import { databasesAmong } from './store.ts';
import { readTaskRow, taskDatabaseOf, type TaskRows } from './task-rows.ts';
import { isTaskDatabase } from './task-database.ts';
import { requireValueTable } from './value-tables.ts';

type PropertyRow = typeof properties.$inferSelect;
type NumberOptions = Pick<PropertyOptions, 'numberFormat' | 'currency'>;

export type { RowChange } from './row-values.ts';

type SetMany = RpcParams<'databases.setMany'>;
type UndoSetMany = RpcParams<'databases.undoSetMany'>;

/** What changed, for telling clients: a database's properties, or rows' values. */
export interface DatabaseChange {
  databaseId: string;
  /** The rows whose values changed; null when the properties did. */
  rows: string[] | null;
  origin: unknown;
  /**
   * The task store wrote it and told the task views itself (#1166), so a
   * change to a project's tasks needs no word to them.
   */
  tasksTold?: boolean;
}

/** A status's options when it is added: not started, under way, done. */
function statusChoices(): PropertyChoice[] {
  return [
    { name: 'Not started', color: 'gray', group: 'todo' },
    { name: 'In progress', color: 'blue', group: 'doing' },
    { name: 'Done', color: 'green', group: 'done' },
  ].map((choice) => ({ id: randomUUID(), ...choice }) as PropertyChoice);
}

/** What a new property of `type` starts with; a number keeps its format. */
function startingOptions(
  type: PropertyType,
  given: NumberOptions = {},
): PropertyOptions {
  if (type === 'status') return { choices: statusChoices() };
  if (type === 'number') return { ...given };
  return hasChoices(type) ? { choices: [] } : {};
}

/** Refuses a set-up that belongs to another type: a relation's target on a text. */
function requireFitting(
  type: PropertyType,
  given: { relation?: unknown; rollup?: unknown; formula?: unknown },
): void {
  if (given.relation && type !== 'relation') {
    throw new PageError('Only a relation links to something.');
  }
  if (given.rollup && type !== 'rollup') {
    throw new PageError('Only a rollup reads through a relation.');
  }
  if (given.formula !== undefined && type !== 'formula') {
    throw new PageError('Only a formula has a formula.');
  }
}

/**
 * A database's properties and its rows' values (#933). A row is a live
 * subpage of a database in use. Values live beside the pages, not in their
 * documents, so a view can filter and sort many rows in one query.
 */
export class RowPropertyStore {
  #db: WorkspaceDb;
  #changed: (change: DatabaseChange) => void;
  #history: RowHistory | undefined;
  #tasks: TaskRows | undefined;

  constructor(
    db: WorkspaceDb,
    changed: (change: DatabaseChange) => void,
    { history, tasks }: { history?: RowHistory; tasks?: TaskRows } = {},
  ) {
    this.#db = db;
    this.#changed = changed;
    this.#history = history;
    this.#tasks = tasks;
  }

  /**
   * A row page's properties and values, or a task's as a row of its
   * project's tasks (#1162); null when `id` is neither. When this row has
   * no ID yet, every row without one gets its number now, in order, and
   * the other views hear of it.
   */
  row(id: string): RowProperties | null {
    let numbered: string | undefined;
    const answer = this.#db.transaction((tx) => {
      const databaseId = databaseOf(tx, id);
      if (databaseId === undefined) return readTaskRow(tx, id);
      if (giveIds(tx, databaseId, id)) numbered = databaseId;
      return readRowsOf(tx, databaseId, [id])[0] ?? null;
    });
    if (numbered)
      this.#changed({ databaseId: numbered, rows: null, origin: undefined });
    return answer;
  }

  /** Sets a row's value for a property; null takes it off. */
  setValue(
    rowId: string,
    propertyId: string,
    value: PropertyValue | null,
    origin?: unknown,
  ): RowProperties {
    // A row page first, as row() reads; then a task of a project.
    const isTask = this.#db.transaction(
      (tx) =>
        databaseOf(tx, rowId) === undefined &&
        taskDatabaseOf(tx, rowId) !== undefined,
    );
    if (isTask) {
      return this.#setTaskValue(rowId, { [propertyId]: value }, origin);
    }
    const [row] = this.setValues(
      [{ rowId, values: { [propertyId]: value } }],
      origin,
    );
    if (!row) throw new PageError('That page is not a row of a database.');
    return row;
  }

  /** Sets task `id`'s values through the task store, which keeps its activity. */
  #setTaskValue(
    id: string,
    values: Record<string, PropertyValue | null>,
    origin: unknown,
  ): RowProperties {
    if (!this.#tasks) throw new PageError('Tasks are not open here.');
    this.#tasks.setFields(id, { fieldValues: values }, origin);
    const row = this.#db.transaction((tx) => readTaskRow(tx, id));
    if (!row) {
      throw new PageError(
        'That task is in no project, so it has no properties.',
      );
    }
    this.#changed({
      databaseId: row.databaseId,
      rows: [id],
      origin,
      tasksTold: true,
    });
    return row;
  }

  /**
   * Sets values of rows of one database in one go, by property id; null
   * takes a value off. A bad value changes nothing at all. `given` may be
   * worked out inside the same transaction. Answers with the rows after.
   */
  setValues(
    given: readonly RowChange[] | ((tx: Tx) => readonly RowChange[]),
    origin?: unknown,
  ): RowProperties[] {
    return this.#write(given, origin, 'read').rows;
  }

  /** First values on newly created copies, before the transaction commits. */
  setInitialValues(changes: readonly RowChange[], origin: unknown): void {
    this.#write(changes, origin, 'create');
  }

  /**
   * Sets property `propertyId` to `value` on rows `rowIds` of database
   * `databaseId` in one go (#998); null takes it off. Answers with the rows
   * it changed and the value each had, for Undo.
   */
  setMany(
    { databaseId, rowIds, propertyId, value }: SetMany,
    origin?: unknown,
  ): { changed: string[]; before: RowValueBefore[] } {
    const { written } = this.#write(
      rowIds.map((rowId) => ({ rowId, values: { [propertyId]: value } })),
      origin,
      'bulk',
      databaseId,
    );
    return {
      changed: written.changed,
      before: written.changed.map((rowId) => ({
        rowId,
        value: written.before.get(rowId)?.[propertyId] ?? null,
      })),
    };
  }

  /**
   * Undoes `setMany`: puts back each row's value from `before`, on the rows
   * still live that still hold `value`, the one it set. A row changed since
   * keeps its new value. Answers with the rows put back.
   */
  undoSetMany(
    { databaseId, propertyId, value, before }: UndoSetMany,
    origin?: unknown,
  ): string[] {
    const { written } = this.#write(
      (tx) => {
        const live = liveRowIds(
          tx,
          databaseId,
          before.map((row) => row.rowId),
        );
        const now = valuesOf(tx, [...live], propertyId);
        // An empty value took the rows' values off: they read null now.
        const set = JSON.stringify(
          value === null || isEmptyValue(value) ? null : value,
        );
        return before
          .filter(
            ({ rowId }) =>
              live.has(rowId) && JSON.stringify(now.get(rowId) ?? null) === set,
          )
          .map(({ rowId, value }) => ({
            rowId,
            values: { [propertyId]: value },
          }));
      },
      origin,
      'bulk',
      databaseId,
    );
    return written.changed;
  }

  /**
   * Writes `given` in one transaction, keeping the rows' history, and tells
   * clients which rows changed. With `databaseId`, the rows must be its
   * own, and no change at all is no error. Answers with the rows after when
   * `read`. Newly created rows have no earlier version to save.
   */
  #write(
    given: readonly RowChange[] | ((tx: Tx) => readonly RowChange[]),
    origin: unknown,
    mode: 'read' | 'bulk' | 'create',
    expected?: string,
  ): { rows: RowProperties[]; written: RowsWritten } {
    const author = authorOf(origin);
    const nothing: RowsWritten = { changed: [], before: new Map() };
    let changes: readonly RowChange[] = [];
    // The other sides of two-way relations, by database: rows changed there.
    let mirrored = new Map<string, string[]>();
    const { rows, databaseId, written, versioned } = this.#db.transaction(
      (tx) => {
        changes = typeof given === 'function' ? given(tx) : given;
        if (expected !== undefined && changes.length === 0) {
          return {
            rows: [],
            databaseId: expected,
            written: nothing,
            versioned: new Set<string>(),
          };
        }
        const databaseId = databaseOfRows(
          tx,
          changes.map((change) => change.rowId),
        );
        if (expected !== undefined && databaseId !== expected) {
          throw new PageError('Those rows are in another database.');
        }
        const versioned = new Set<string>();
        if (mode !== 'create') {
          for (const { rowId } of changes) {
            if (this.#history?.before(tx, rowId, author)) versioned.add(rowId);
          }
        }
        const written = writeRows(tx, databaseId, changes, author);
        mirrored = writeLinks(tx, { databaseId, changes, written, author });
        const rows =
          mode === 'read'
            ? readRowsOf(
                tx,
                databaseId,
                changes.map(({ rowId }) => rowId),
              )
            : [];
        return { rows, databaseId, written, versioned };
      },
    );
    const changed = new Set(written.changed);
    for (const rowId of new Set(changes.map((change) => change.rowId))) {
      if (changed.has(rowId) || versioned.has(rowId)) {
        this.#history?.after(rowId, author, versioned.has(rowId));
      }
    }
    if (changed.size > 0) {
      this.#changed({ databaseId, rows: written.changed, origin });
    }
    for (const [other, rows] of mirrored) {
      this.#changed({ databaseId: other, rows, origin });
    }
    return { rows, written };
  }

  /**
   * Adds a property at the end of database `databaseId`'s properties, with
   * `choices` as its first options: all of it, or nothing if one is refused.
   */
  addProperty(
    databaseId: string,
    {
      name,
      type,
      options,
      relation,
      rollup,
      formula,
      choices = [],
    }: {
      name: string;
      type: PropertyType;
      options?: NumberOptions | undefined;
      relation?: RelationInput | undefined;
      rollup?: RollupInput | undefined;
      /** A formula's words (#913). */
      formula?: string | undefined;
      choices?: readonly string[] | undefined;
    },
    origin?: unknown,
  ): Property {
    let partnerDatabase: string | undefined;
    const added = this.#db.transaction((tx) => {
      if (!isTaskDatabase(tx, databaseId)) {
        requireLive(tx, databaseId);
        if (!databasesAmong(tx, [databaseId]).has(databaseId)) {
          throw new PageError('That page is not a database.');
        }
      }
      const siblings = propertiesOf(tx, databaseId);
      if (siblings.length >= MAX_DATABASE_PROPERTIES) {
        throw new PageError(DATABASE_FULL_TEXT);
      }
      if (siblings.some((p) => sameName(p.name, name))) {
        throw new PageError(`This database already has ${name}.`);
      }
      requireFitting(type, { relation, rollup, formula });
      const id = randomUUID();
      let starting = startingOptions(type, options);
      if (type === 'relation') {
        const made = newRelation(tx, {
          databaseId,
          id,
          name,
          input: relation,
        });
        starting = made.options;
        partnerDatabase = made.partnerDatabase;
      }
      if (type === 'rollup') starting = rollupOptions(tx, siblings, rollup);
      if (type === 'formula') {
        starting = formulaOptions(siblings, formula, { id, name }, options);
      }
      const row: PropertyRow = {
        id,
        ...requireValueTable(tx, databaseId).owner,
        name,
        type,
        options: starting,
        position: siblings.length,
        createdAt: now(),
      };
      tx.insert(properties).values(row).run();
      if (type === 'id') giveIds(tx, databaseId);
      for (const choice of choices) {
        addChoiceIn(tx, requireProperty(tx, row.id), choice);
      }
      const made = propertiesOf(tx, databaseId).find((p) => p.id === id);
      return made ?? requireProperty(tx, id);
    });
    this.#changed({ databaseId, rows: null, origin });
    if (partnerDatabase && partnerDatabase !== databaseId) {
      this.#changed({ databaseId: partnerDatabase, rows: null, origin });
    }
    return added;
  }

  /**
   * Adds an option to a select, multi-select or status property, at the end.
   * An option of that name already there is returned as it is.
   */
  addChoice(
    propertyId: string,
    name: string,
    origin?: unknown,
  ): PropertyChoice {
    const { choice, databaseId, added } = this.#db.transaction((tx) => {
      const property = requireProperty(tx, propertyId);
      return {
        ...addChoiceIn(tx, property, name),
        databaseId: property.databaseId,
      };
    });
    if (added) this.#changed({ databaseId, rows: null, origin });
    return choice;
  }

  /**
   * Sets rows' values as an agent or front matter gives them (#935):
   * properties by name or id, options by name (added when new), dates and
   * numbers as words. With `ariadneOwn: 'skip'`, values Ariadne sets
   * itself (an ID, times) are passed over, as front matter shows them.
   */
  setInput(
    changes: readonly InputChange[],
    {
      origin,
      ariadneOwn = 'refuse',
      newRows = false,
    }: {
      origin?: unknown;
      ariadneOwn?: 'refuse' | 'skip';
      newRows?: boolean;
    } = {},
  ): void {
    let choicesAddedTo: string | undefined;
    const input = (tx: Tx) => {
      const databaseId = databaseOfRows(
        tx,
        changes.map((change) => change.rowId),
      );
      let own = propertiesOf(tx, databaseId);
      const named = (ref: string) => findProperty(own, ref);
      for (const { values } of changes) {
        for (const [ref, input] of Object.entries(values)) {
          for (const name of missingChoices(named(ref), input)) {
            if (addChoiceIn(tx, named(ref), name).added)
              choicesAddedTo = databaseId;
            own = propertiesOf(tx, databaseId);
          }
        }
      }
      return changes.map(({ rowId, values }) => ({
        rowId,
        values: Object.fromEntries(
          Object.entries(values)
            .map(([ref, input]) => [named(ref), input] as const)
            .filter(
              ([property]) =>
                ariadneOwn === 'refuse' || !isSetByAriadne(property.type),
            )
            .map(([property, input]) => [
              property.id,
              isLinkType(property.type)
                ? linkInput(tx, property, input)
                : inputValue(property, input),
            ]),
        ),
      }));
    };
    this.#write(input, origin, newRows ? 'create' : 'bulk');
    if (choicesAddedTo) {
      this.#changed({ databaseId: choicesAddedTo, rows: null, origin });
    }
  }
}

/**
 * Adds option `name` to `property`, at the end, inside the caller's
 * transaction; an option of that name already there is answered as it is.
 */
function addChoiceIn(
  tx: Tx,
  property: Property,
  name: string,
): { choice: PropertyChoice; added: boolean } {
  if (!hasChoices(property.type)) {
    throw new PageError(`${property.name} has no options.`);
  }
  const choices = property.options.choices ?? [];
  const found = choices.find((c) => sameName(c.name, name));
  if (found) return { choice: found, added: false };
  if (choices.length >= MAX_PROPERTY_CHOICES) {
    throw new PageError(
      `${property.name} can have ${MAX_PROPERTY_CHOICES} options. Delete one first.`,
    );
  }
  const problem = FieldChoiceName.safeParse(name).error?.issues[0]?.message;
  if (problem) throw new PageError(`${property.name}: ${problem}`);
  const choice: PropertyChoice = {
    id: randomUUID(),
    name,
    color: nextChoiceColor(choices),
    ...(property.type === 'status' ? { group: 'todo' as const } : {}),
  };
  tx.update(properties)
    .set({ options: { ...property.options, choices: [...choices, choice] } })
    .where(eq(properties.id, property.id))
    .run();
  return { choice, added: true };
}

/**
 * Keeps row pages' history when their values change (#935): `before`
 * inside the change's transaction saves a version when someone else's
 * edits are pending, and `after` waits for changes to pause.
 */
export interface RowHistory {
  before(tx: Tx, id: string, author: RowAuthor): boolean;
  after(id: string, author: RowAuthor, versioned: boolean): void;
}
