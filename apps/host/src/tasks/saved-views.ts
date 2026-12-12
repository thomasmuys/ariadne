import {
  MAX_SAVED_VIEWS,
  type DatabaseViewSettings,
  type RpcMethodName,
  type SavedView,
  type SavedViewSettings,
} from '@ariadne/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { views } from '../db/databases-schema.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { foldName } from './store/labels.ts';
import { requireProject } from './store/queries.ts';
import { now, TaskError, type Tx } from './store/rows.ts';

type ViewRow = typeof views.$inferSelect;

/** Views of tasks, not of a database's rows. */
const taskViews = isNull(views.databaseId);

/** Whether stored settings are a task view's, not a database view's. */
const isTaskSettings = (
  settings: SavedViewSettings | DatabaseViewSettings,
): settings is SavedViewSettings => 'filters' in settings;

function toView({ id, projectId, name, settings }: ViewRow): SavedView {
  if (!isTaskSettings(settings)) throw new TaskError('View not found');
  return { id, projectId, name, settings };
}

/** A view's new name or settings, as `update` takes them. */
export interface SavedViewChange {
  name?: string | undefined;
  settings?: SavedViewSettings | undefined;
}

/**
 * Saved views: named task view settings, kept per project (or for all
 * tasks) and shown as tabs above the tasks. Names are unique within a
 * project, ignoring case. `changed` runs after every change.
 */
export class SavedViewStore {
  #db: WorkspaceDb;
  #listeners = new Set<(origin: unknown) => void>();

  constructor(db: WorkspaceDb, changed?: (origin: unknown) => void) {
    this.#db = db;
    if (changed) this.onChange(changed);
  }

  onChange(listener: (origin: unknown) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(origin: unknown): void {
    for (const listener of this.#listeners) listener(origin);
  }

  /** Every view, by project, in the order they were made. */
  list(): SavedView[] {
    return this.#db
      .select()
      .from(views)
      .where(taskViews)
      .orderBy(asc(views.projectId), asc(views.position))
      .all()
      .map(toView);
  }

  /** Saves a view after the others of its project. */
  create(view: Omit<SavedView, 'id'>, origin?: unknown): SavedView {
    const row = this.#db.transaction((tx) => {
      requireProject(tx, view.projectId);
      const siblings = viewsOf(tx, view.projectId);
      if (siblings.length >= MAX_SAVED_VIEWS) {
        throw new TaskError(
          `A project can keep ${MAX_SAVED_VIEWS} views. Delete one first.`,
        );
      }
      checkName(siblings, view.name);
      const created: ViewRow = {
        id: randomUUID(),
        ...view,
        databaseId: null,
        position: Math.max(-1, ...siblings.map((s) => s.position)) + 1,
        createdAt: now(),
      };
      tx.insert(views).values(created).run();
      return created;
    });
    this.#changed(origin);
    return toView(row);
  }

  /** Renames a view, or saves new settings into it. */
  update(id: string, change: SavedViewChange, origin?: unknown): SavedView {
    const row = this.#db.transaction((tx) => {
      const before = requireView(tx, id);
      if (change.name !== undefined) {
        checkName(
          viewsOf(tx, before.projectId).filter((view) => view.id !== id),
          change.name,
        );
      }
      const next = {
        name: change.name ?? before.name,
        settings: change.settings ?? before.settings,
      };
      tx.update(views).set(next).where(eq(views.id, id)).run();
      return { ...before, ...next };
    });
    this.#changed(origin);
    return toView(row);
  }

  delete(id: string, origin?: unknown): string {
    this.#db.transaction((tx) => {
      requireView(tx, id);
      tx.delete(views).where(eq(views.id, id)).run();
    });
    this.#changed(origin);
    return id;
  }
}

function viewsOf(tx: Tx, projectId: string | null): ViewRow[] {
  return tx
    .select()
    .from(views)
    .where(
      and(
        taskViews,
        projectId === null
          ? isNull(views.projectId)
          : eq(views.projectId, projectId),
      ),
    )
    .all();
}

function requireView(tx: Tx, id: string): ViewRow {
  const row = tx
    .select()
    .from(views)
    .where(and(eq(views.id, id), taskViews))
    .all();
  if (!row[0]) throw new TaskError('View not found');
  return row[0];
}

function checkName(siblings: readonly ViewRow[], name: string): void {
  if (siblings.some((view) => foldName(view.name) === foldName(name))) {
    throw new TaskError(`There is already a view named ${name}.`);
  }
}

type SavedViewMethod = Extract<RpcMethodName, `savedViews.${string}`>;

/**
 * The `savedViews.*` methods. Other clients hear of a change through
 * `savedViews.changed`; the one that made it has the answer.
 */
export function savedViewFeature({
  workspace,
  clients,
}: HostContext): HostFeature<SavedViewMethod> {
  const { views } = workspace.tasks;
  const unsubscribe = views.onChange((origin) =>
    clients.broadcast(
      { type: 'event', event: 'savedViews.changed', data: {} },
      (connection) => connection !== origin,
    ),
  );
  return {
    close: () => {
      unsubscribe();
      return Promise.resolve();
    },
    handlers: {
      'savedViews.list': () => views.list(),
      'savedViews.create': (view, connection) => views.create(view, connection),
      'savedViews.update': ({ id, ...change }, connection) =>
        views.update(id, change, connection),
      'savedViews.delete': ({ id }, connection) => ({
        deleted: views.delete(id, connection),
      }),
    },
  };
}
