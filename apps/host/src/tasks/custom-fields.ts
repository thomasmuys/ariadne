import {
  MAX_PROJECT_FIELDS,
  type CustomField,
  type CustomFieldType,
  type FieldChoice,
} from '@ariadne/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { customFields, taskFieldValues } from '../db/custom-fields-schema.ts';
import type { TaskActivityLog } from './activity/log.ts';
import { withField } from './activity/reach.ts';
import { requireField, toField } from './store/field-values.ts';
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
    const query = this.#db.select().from(customFields);
    return (
      projectId === undefined
        ? query
        : query.where(eq(customFields.projectId, projectId))
    )
      .orderBy(asc(customFields.projectId), asc(customFields.position))
      .all()
      .map(toField);
  }

  /** Adds a field at the end of its project's fields. */
  create(field: NewCustomField, origin?: unknown): CustomField {
    const created = this.#db.transaction((tx) => {
      requireProject(tx, field.projectId);
      const siblings = tx
        .select()
        .from(customFields)
        .where(eq(customFields.projectId, field.projectId))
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
        type: field.type,
        choices: newChoices(field.type, [], field.choices ?? []),
        position: Math.max(-1, ...siblings.map((s) => s.position)) + 1,
        createdAt: now(),
      };
      tx.insert(customFields).values(row).run();
      return toField(row);
    });
    this.#changed(origin);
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
          eq(taskFieldValues.fieldId, id),
          inArray(
            taskFieldValues.value,
            gone.map((choice) => choice.id),
          ),
        );
        const holders = tx
          .select({ id: taskFieldValues.taskId })
          .from(taskFieldValues)
          .where(lost)
          .all()
          .map((row) => row.id);
        this.#activity.around(tx, holders, origin, () =>
          tx.delete(taskFieldValues).where(lost).run(),
        );
      }
      tx.update(customFields)
        .set({ name, choices })
        .where(eq(customFields.id, id))
        .run();
      return toField({ ...before, name, choices });
    });
    this.#changed(origin);
    return updated;
  }

  /** Deletes a field; every task's value for it goes too. */
  delete(id: string, origin?: unknown): string {
    this.#db.transaction((tx) => {
      requireField(tx, id);
      this.#activity.around(tx, withField(tx, id), origin, () =>
        tx.delete(customFields).where(eq(customFields.id, id)).run(),
      );
    });
    this.#changed(origin);
    return id;
  }
}

function siblingsOf(tx: Tx, projectId: string, except: string) {
  return tx
    .select()
    .from(customFields)
    .where(eq(customFields.projectId, projectId))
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
    if (id !== undefined && !had.some((choice) => choice.id === id)) {
      throw new TaskError('Choice not found');
    }
    return { id: id ?? randomUUID(), name };
  });
}
