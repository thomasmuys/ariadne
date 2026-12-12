import {
  isLinkType,
  MAX_PROJECT_FIELDS,
  type CustomField,
  type CustomFieldType,
  type DatabaseRow,
  type FieldChoice,
  type LinkWords,
  type Property,
  type PropertyValue,
  type RowValues,
} from '@ariadne/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { tasks } from '../db/schema.ts';
import { properties, taskPropertyValues } from '../db/databases-schema.ts';
import type { TaskActivityLog } from './activity/log.ts';
import { withField } from './activity/reach.ts';
import { linkInput, linkWords } from '../databases/link-input.ts';
import { propertiesOf } from '../databases/property-reads.ts';
import { shownTaskRows } from '../databases/task-rows.ts';
import {
  inputValue,
  missingChoices,
  type InputValue,
} from '../databases/row-input.ts';
import {
  fieldColumns,
  requireField,
  taskFields,
  taskPropertiesOf,
  toField,
} from './store/field-values.ts';
import { foldName } from './store/labels.ts';
import { requireProject } from './store/queries.ts';
import { now, TaskError, type Tx } from './store/rows.ts';

/** A new field, as `create` takes it. */
export interface NewCustomField {
  projectId: string;
  name: string;
  type: CustomFieldType;
  /** A choice field's options, in order. */
  choices?: readonly string[] | undefined;
}

/** A change to a field: a new name, or a choice field's whole list of choices. */
export interface CustomFieldChange {
  name?: string | undefined;
  /** A choice with an id keeps it; one left out is taken off every task. */
  choices?: readonly { id?: string | undefined; name: string }[] | undefined;
}

/**
 * Custom fields: fields a project's tasks can fill in, such as Engine with
 * Unity and Godot. Their values live with the tasks (`TaskStore.setFields`).
 * Changes reach clients as task changes, through `changed`.
 */
export class CustomFieldStore {
  #db: WorkspaceDb;
  #changed: (origin: unknown) => void;

  #activity: TaskActivityLog;
  #propertyListeners = new Set<(projectId: string, origin: unknown) => void>();

  constructor(
    db: WorkspaceDb,
    changed: (origin: unknown) => void,
    activity: TaskActivityLog,
  ) {
    this.#db = db;
    this.#changed = changed;
    this.#activity = activity;
  }

  /** Every field, by project, in each project's order; or only `projectId`'s. */
  list(projectId?: string): CustomField[] {
    const query = this.#db.select().from(properties);
    return (
      projectId === undefined
        ? query.where(taskFields)
        : query.where(eq(properties.projectId, projectId))
    )
      .orderBy(asc(properties.projectId), asc(properties.position))
      .all()
      .flatMap((row) => toField(row) ?? []);
  }

  /**
   * Every task property of `projectId` (or of every project, project by
   * project), in order, as database properties: every type, not only the
   * four the task views show (#1162), each rollup's and formula's result
   * known (#1166).
   */
  properties(projectId?: string): Property[] {
    return this.#db.transaction((tx) => {
      const stored = taskPropertiesOf(tx, projectId);
      const projects = [...new Set(stored.map((p) => p.databaseId))];
      return projects.flatMap((id) => propertiesOf(tx, id));
    });
  }

  /**
   * Tasks `ids` as rows of their projects' tasks, by id, with rollups,
   * formulas, IDs and authors worked out (#1166); tasks in no project, or
   * in one without properties, are left out.
   */
  shown(ids: readonly string[]): Map<string, DatabaseRow> {
    return this.#db.transaction((tx) => shownTaskRows(tx, ids));
  }

  /** Names for the links among `values`: tasks' and pages' titles, people. */
  words(values: readonly RowValues[]): LinkWords {
    return linkWords(
      this.#db,
      values.map((v) => ({ values: v })),
    );
  }

  /**
   * Values as an agent gives them, by property name, as `projectId`'s task
   * properties store them: options, tasks and pages by name, dates and
   * numbers as words. Throws why one can't be read.
   */
  inputValues(
    projectId: string,
    byName: Readonly<Record<string, InputValue>>,
  ): Record<string, PropertyValue | null> {
    const own = this.properties(projectId);
    const values: Record<string, PropertyValue | null> = {};
    for (const [name, input] of Object.entries(byName)) {
      const property = own.find((p) => foldName(p.name) === foldName(name));
      if (!property) {
        throw new TaskError(
          own.length === 0
            ? "This task's project has no task properties."
            : `This task's project has no property called “${name}”. Its properties: ${own.map((p) => p.name).join(', ')}.`,
        );
      }
      const missing = missingChoices(property, input)[0];
      if (missing !== undefined) {
        const names = property.options.choices?.map((c) => c.name);
        throw new TaskError(
          `${property.name} has no option “${missing}”. Its options: ${names?.join(', ') || 'none yet'}.`,
        );
      }
      values[property.id] = isLinkType(property.type)
        ? linkInput(this.#db, property, input)
        : inputValue(property, input);
    }
    return values;
  }

  /** Task properties changed elsewhere (the databases module): tell the task views. */
  told(origin: unknown): void {
    this.#changed(origin);
  }

  /**
   * Calls `listener` with the project whose properties changed here, so the
   * databases module tells the open task's properties (#1162).
   */
  onProperties(
    listener: (projectId: string, origin: unknown) => void,
  ): () => void {
    this.#propertyListeners.add(listener);
    return () => this.#propertyListeners.delete(listener);
  }

  #tell(projectId: string, origin: unknown): void {
    this.#changed(origin);
    for (const listener of this.#propertyListeners) listener(projectId, origin);
  }

  /** Adds a field at the end of its project's fields. */
  create(field: NewCustomField, origin?: unknown): CustomField {
    const created = this.#db.transaction((tx) => {
      requireProject(tx, field.projectId);
      const siblings = tx
        .select()
        .from(properties)
        .where(eq(properties.projectId, field.projectId))
        .all();
      if (siblings.length >= MAX_PROJECT_FIELDS) {
        throw new TaskError(
          `A project can have ${MAX_PROJECT_FIELDS} fields. Delete one first.`,
        );
      }
      checkName(siblings, field.name);
      const row = {
        id: randomUUID(),
        projectId: field.projectId,
        name: field.name,
        databaseId: null,
        ...fieldColumns(
          field.type,
          newChoices(field.type, [], field.choices ?? []),
        ),
        position: Math.max(-1, ...siblings.map((s) => s.position)) + 1,
        createdAt: now(),
      };
      tx.insert(properties).values(row).run();
      return requireField(tx, row.id);
    });
    this.#tell(created.projectId, origin);
    return created;
  }

  /**
   * Renames a field or replaces its choices. Tasks lose the choices left
   * out; a new name another field of the project has is refused.
   */
  update(id: string, change: CustomFieldChange, origin?: unknown): CustomField {
    const updated = this.#db.transaction((tx) => {
      const before = requireField(tx, id);
      const name = change.name ?? before.name;
      if (change.name !== undefined) {
        checkName(siblingsOf(tx, before.projectId, id), name);
      }
      const choices =
        change.choices === undefined
          ? before.choices
          : newChoices(before.type, before.choices, change.choices);
      const kept = new Set(choices.map((choice) => choice.id));
      const gone = before.choices.filter((choice) => !kept.has(choice.id));
      if (gone.length > 0) {
        const lost = and(
          eq(taskPropertyValues.propertyId, id),
          inArray(
            taskPropertyValues.value,
            gone.map((choice) => choice.id),
          ),
        );
        const holders = tx
          .select({ id: taskPropertyValues.taskId })
          .from(taskPropertyValues)
          .where(lost)
          .all()
          .map((row) => row.id);
        this.#activity.around(tx, holders, origin, () =>
          tx.delete(taskPropertyValues).where(lost).run(),
        );
      }
      tx.update(properties)
        .set(
          before.type === 'choice' && change.choices
            ? { name, options: { choices } }
            : { name },
        )
        .where(eq(properties.id, id))
        .run();
      return { ...before, name, choices };
    });
    this.#tell(updated.projectId, origin);
    return updated;
  }

  /** Choice ids by task, for undo when a choice is removed. */
  picks(id: string): Map<string, string> {
    const rows = this.#db
      .select()
      .from(taskPropertyValues)
      .where(eq(taskPropertyValues.propertyId, id))
      .all();
    const picked = new Map<string, string>();
    for (const row of rows)
      if (typeof row.value === 'string') picked.set(row.taskId, row.value);
    return picked;
  }

  /** Restore the old choice ids and lost picks, leaving later picks alone. */
  undo(
    before: CustomField | null,
    after: CustomField,
    lost: readonly { taskId: string; value: string }[],
    origin: unknown,
  ): void {
    const { id, projectId } = after;
    if (!isDeepStrictEqual(requireField(this.#db, id), after))
      throw new TaskError('That field has changed since.');
    if (!before) {
      if (withField(this.#db, id).length)
        throw new TaskError('That field is now in use.');
      this.delete(id, origin);
      return;
    }
    const kept = new Set(before.choices.map((c) => c.id));
    if (
      after.type === 'choice' &&
      [...this.picks(id).values()].some((value) => !kept.has(value))
    )
      throw new TaskError('A new choice is now in use.');
    this.#db.transaction((tx) => {
      checkName(siblingsOf(tx, projectId, id), before.name);
      const options =
        before.type === 'choice'
          ? { options: { choices: before.choices } }
          : {};
      tx.update(properties)
        .set({ name: before.name, ...options })
        .where(eq(properties.id, id))
        .run();
      if (!lost.length) return;
      const own = new Set(
        tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(eq(tasks.projectId, projectId))
          .all()
          .map((row) => row.id),
      );
      const restore = lost.filter((row) => own.has(row.taskId));
      this.#activity.around(
        tx,
        restore.map((row) => row.taskId),
        origin,
        () => {
          for (const row of restore)
            tx.insert(taskPropertyValues)
              .values({ ...row, propertyId: id })
              .onConflictDoNothing()
              .run();
        },
      );
    });
    this.#tell(projectId, origin);
  }

  /** Deletes a field; every task's value for it goes too. */
  delete(id: string, origin?: unknown): string {
    const { projectId } = this.#db.transaction((tx) => {
      const field = requireField(tx, id);
      this.#activity.around(tx, withField(tx, id), origin, () =>
        tx.delete(properties).where(eq(properties.id, id)).run(),
      );
      return field;
    });
    this.#tell(projectId, origin);
    return id;
  }
}

function siblingsOf(tx: Tx, projectId: string, except: string) {
  return tx
    .select()
    .from(properties)
    .where(eq(properties.projectId, projectId))
    .all()
    .filter((field) => field.id !== except);
}

/** Refuses `name` when one of `others` has it already, ignoring case. */
function checkName(others: readonly { name: string }[], name: string): void {
  const clash = others.find((f) => foldName(f.name) === foldName(name));
  if (clash) {
    throw new TaskError(
      `This project already has a field called ${clash.name}.`,
    );
  }
}

/**
 * The choices a field of `type` ends up with: `wanted` in order, keeping the
 * ids of `had` that it names and giving new ones fresh ids. Only a choice
 * field has choices, and no two share a name, ignoring case.
 */
function newChoices(
  type: CustomFieldType,
  had: readonly FieldChoice[],
  wanted: readonly (string | { id?: string | undefined; name: string })[],
): FieldChoice[] {
  if (type !== 'choice') {
    if (wanted.length > 0)
      throw new TaskError('Only a choice field has choices.');
    return [];
  }
  const seen = new Set<string>();
  return wanted.map((item) => {
    const { id, name } = typeof item === 'string' ? { name: item } : item;
    if (seen.has(foldName(name))) {
      throw new TaskError(`There are two choices called ${name}.`);
    }
    seen.add(foldName(name));
    if (id === undefined) return { id: randomUUID(), name };
    const previous = had.find((choice) => choice.id === id);
    if (!previous) throw new TaskError('Choice not found');
    // Choices made through the property editor also carry a colour.
    return { ...previous, name };
  });
}
