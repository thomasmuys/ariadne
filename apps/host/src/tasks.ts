import {
  descendantsOf,
  LABEL_COLORS,
  placementProblem,
  type LabelColor,
  type SubtasksOnDone,
  type Task,
  type TaskKind,
  type TaskLabel,
  type TaskNode,
  type TaskPriority,
  type TaskStatus,
} from '@ariadne/contracts';
import { asc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import {
  projects,
  taskDocs,
  taskLabelLinks,
  taskLabels,
  tasks,
  workspaceMeta,
} from './db/schema.ts';
import { RpcError } from './rpc.ts';

/** A request the client got wrong, such as a missing task. */
export class TaskError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

type TaskRow = typeof tasks.$inferSelect;

/** A change to tasks, for telling clients. `origin` made it and is not told. */
export type TaskChange =
  | { kind: 'list'; origin: unknown }
  | { kind: 'description'; id: string; update: Uint8Array; origin: unknown };

const NEXT_NUMBER_KEY = 'next_task_number';
const STATUS_ORDER: Record<TaskStatus, number> = { todo: 0, doing: 1, done: 2 };
const now = () => new Date().toISOString();

function toTask(row: TaskRow, labels: readonly string[] = []): Task {
  return {
    id: row.id,
    key: `T-${row.number}`,
    title: row.title,
    status: row.status,
    position: row.position,
    priority: row.priority,
    dueDate: row.dueDate,
    labels: [...labels],
    kind: row.kind,
    parentId: row.parentId,
    doneAt: row.doneAt,
    projectId: row.projectId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type LabelRow = typeof taskLabels.$inferSelect;

const toLabel = ({ id, name, color }: LabelRow): TaskLabel => ({
  id,
  name,
  color,
});

/** Most labels a workspace can have; agents can make them too. */
export const MAX_LABELS = 200;

const foldName = (name: string) =>
  name.replace(/\s+/g, ' ').trim().toLowerCase();

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
  a.name.localeCompare(b.name);

/** The fields `setFields` changes; any left out stay as they are. */
export interface TaskFields {
  priority?: TaskPriority | undefined;
  dueDate?: string | null | undefined;
  labels?: readonly string[] | undefined;
  kind?: TaskKind | undefined;
  /** The epic or task to sit inside; null takes it out. */
  parentId?: string | null | undefined;
  /** The project; null takes it out of any. */
  projectId?: string | null | undefined;
}

/** Where a new task goes in the epic, task, subtask chain. */
export interface TaskPlacement {
  kind?: TaskKind | undefined;
  parentId?: string | null | undefined;
  /** Without a parent; a task inside one takes its parent's project. */
  projectId?: string | null | undefined;
}

type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

/** Tasks and their descriptions, stored in the workspace database. */
export class TaskStore {
  #db: WorkspaceDb;
  #listeners = new Set<(change: TaskChange) => void>();

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Calls `listener` after every committed change. Returns an unsubscribe. */
  onChange(listener: (change: TaskChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Changes held back by `hold`, sent once its work commits. */
  #held: TaskChange[] | undefined;

  /**
   * Runs `work` and sends the changes it makes only once it returns, so
   * listeners never hear of changes an outer transaction rolls back. Repeated
   * list changes are sent once.
   */
  hold<T>(work: () => T): T {
    if (this.#held) return work();
    const held: TaskChange[] = [];
    this.#held = held;
    let result: T;
    try {
      result = work();
    } finally {
      this.#held = undefined;
    }
    const seen = new Set<string>();
    for (const change of held) {
      if (change.kind !== 'list') this.#emit(change);
      else if (!seen.has(change.kind)) {
        seen.add(change.kind);
        this.#emit(change);
      }
    }
    return result;
  }

  #emit(change: TaskChange): void {
    if (this.#held) {
      this.#held.push(change);
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[host] task change listener failed', error);
      }
    }
  }

  /** Every task, ordered by status (todo, doing, done) then position. */
  list(): Task[] {
    const labels = this.#labelsOf();
    return this.#db
      .select()
      .from(tasks)
      .all()
      .sort(
        (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          a.position - b.position,
      )
      .map((row) => toTask(row, labels.get(row.id)));
  }

  get(id: string): Task {
    return this.#toTask(this.#require(id));
  }

  /**
   * Sets a task's priority, due date or labels. `labels` replaces the whole
   * set; every id must be a label that exists.
   */
  setFields(id: string, fields: TaskFields, origin?: unknown): Task {
    const task = this.#db.transaction((tx) => {
      const before = this.#require(id, tx);
      const set: Partial<TaskRow> = {};
      if (fields.priority !== undefined && fields.priority !== before.priority)
        set.priority = fields.priority;
      if (fields.dueDate !== undefined && fields.dueDate !== before.dueDate)
        set.dueDate = fields.dueDate;
      const kind = fields.kind ?? before.kind;
      let parentId =
        fields.parentId === undefined ? before.parentId : fields.parentId;
      let projectId = before.projectId;
      if (fields.projectId !== undefined && fields.projectId !== projectId) {
        this.#requireProject(fields.projectId, tx);
        projectId = fields.projectId;
        // A parent in another project would split the tree: leave it.
        if (
          parentId !== null &&
          fields.parentId === undefined &&
          this.#require(parentId, tx).projectId !== projectId
        )
          parentId = null;
      }
      if (kind !== before.kind || parentId !== before.parentId) {
        this.#checkPlacement(id, { kind, parentId }, tx);
        if (kind !== before.kind) set.kind = kind;
        if (parentId !== before.parentId) set.parentId = parentId;
      }
      // A parent brings its own project.
      if (parentId !== null) projectId = this.#require(parentId, tx).projectId;
      if (projectId !== before.projectId) {
        set.projectId = projectId;
        const inside = descendantsOf(this.#nodes(tx), id).map((n) => n.id);
        if (inside.length > 0) {
          tx.update(tasks)
            .set({ projectId, updatedAt: now() })
            .where(inArray(tasks.id, inside))
            .run();
        }
      }
      let labelsChanged = false;
      if (fields.labels !== undefined) {
        const wanted = [...new Set(fields.labels)];
        const had = this.#labelsOf([id], tx).get(id) ?? [];
        labelsChanged =
          wanted.length !== had.length ||
          wanted.some((label) => !had.includes(label));
        if (labelsChanged) {
          if (wanted.length > 0) {
            const found = tx
              .select({ id: taskLabels.id })
              .from(taskLabels)
              .where(inArray(taskLabels.id, wanted))
              .all();
            if (found.length !== wanted.length)
              throw new TaskError('Label not found');
          }
          tx.delete(taskLabelLinks).where(eq(taskLabelLinks.taskId, id)).run();
          if (wanted.length > 0) {
            tx.insert(taskLabelLinks)
              .values(wanted.map((labelId) => ({ taskId: id, labelId })))
              .run();
          }
        }
      }
      if (Object.keys(set).length === 0 && !labelsChanged) return undefined;
      tx.update(tasks)
        .set({ ...set, updatedAt: now() })
        .where(eq(tasks.id, id))
        .run();
      return this.#toTask(this.#require(id, tx), tx);
    });
    if (!task) return this.get(id);
    this.#emit({ kind: 'list', origin });
    return task;
  }

  /** Every label, by name. */
  labels(): TaskLabel[] {
    return this.#db.select().from(taskLabels).all().sort(byName).map(toLabel);
  }

  /**
   * The label called `name`, ignoring case, if there is one. Compared here
   * rather than in SQL, whose `lower()` folds only ASCII letters.
   */
  findLabel(name: string, tx: Tx = this.#db): TaskLabel | undefined {
    const wanted = foldName(name);
    const row = tx
      .select()
      .from(taskLabels)
      .all()
      .find((label) => foldName(label.name) === wanted);
    return row && toLabel(row);
  }

  /**
   * Adds a label, or returns the one already called `name` (ignoring case).
   * Without a colour, takes the least used one.
   */
  createLabel(name: string, color?: LabelColor, origin?: unknown): TaskLabel {
    const result = this.#db.transaction((tx) => {
      const existing = this.findLabel(name, tx);
      if (existing) return { label: existing, created: false };
      const rows = tx.select().from(taskLabels).all();
      if (rows.length >= MAX_LABELS) {
        throw new TaskError(
          `There are already ${MAX_LABELS} labels. Delete some first.`,
        );
      }
      const row: LabelRow = {
        id: randomUUID(),
        name: name.trim(),
        color: color ?? leastUsed(rows.map((r) => r.color)),
        createdAt: now(),
      };
      tx.insert(taskLabels).values(row).run();
      return { label: toLabel(row), created: true };
    });
    if (result.created) this.#emit({ kind: 'list', origin });
    return result.label;
  }

  /** Renames or recolours a label. A name another label has is refused. */
  updateLabel(
    id: string,
    fields: { name?: string | undefined; color?: LabelColor | undefined },
    origin?: unknown,
  ): TaskLabel {
    const label = this.#db.transaction((tx) => {
      const row = tx
        .select()
        .from(taskLabels)
        .where(eq(taskLabels.id, id))
        .get();
      if (!row) throw new TaskError('Label not found');
      const name = fields.name?.trim() ?? row.name;
      const clash = this.findLabel(name, tx);
      if (clash && clash.id !== id)
        throw new TaskError(`There is already a label called ${clash.name}`);
      const next = { ...row, name, color: fields.color ?? row.color };
      tx.update(taskLabels)
        .set({ name: next.name, color: next.color })
        .where(eq(taskLabels.id, id))
        .run();
      return toLabel(next);
    });
    this.#emit({ kind: 'list', origin });
    return label;
  }

  /** Deletes a label; the tasks that carried it lose it. */
  deleteLabel(id: string, origin?: unknown): string {
    const deleted = this.#db
      .delete(taskLabels)
      .where(eq(taskLabels.id, id))
      .returning({ id: taskLabels.id })
      .get();
    if (!deleted) throw new TaskError('Label not found');
    this.#emit({ kind: 'list', origin });
    return id;
  }

  /** Adds a task at the end of `status`, as an epic or inside a parent if asked. */
  create(
    title: string,
    status: TaskStatus = 'todo',
    origin?: unknown,
    { kind = 'task', parentId = null, projectId = null }: TaskPlacement = {},
  ): Task {
    const task = this.#db.transaction((tx) => {
      const id = randomUUID();
      if (kind !== 'task' || parentId !== null) {
        this.#checkPlacement(id, { kind, parentId }, tx);
      }
      const project =
        parentId !== null ? this.#require(parentId, tx).projectId : projectId;
      if (parentId === null) this.#requireProject(project, tx);
      const number = this.#takeNumber(tx);
      const row: TaskRow = {
        id,
        number,
        title,
        status,
        position: this.#column(status, tx).length,
        priority: 'none',
        dueDate: null,
        kind,
        parentId,
        doneAt: status === 'done' ? now() : null,
        projectId: project,
        createdAt: now(),
        updatedAt: now(),
      };
      tx.insert(tasks).values(row).run();
      tx.insert(taskDocs)
        .values({
          taskId: row.id,
          state: Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())),
        })
        .run();
      return toTask(row);
    });
    this.#emit({ kind: 'list', origin });
    return task;
  }

  rename(id: string, title: string, origin?: unknown): Task {
    const row = this.#db
      .update(tasks)
      .set({ title, updatedAt: now() })
      .where(eq(tasks.id, id))
      .returning()
      .get();
    if (!row) throw new TaskError('Task not found');
    this.#emit({ kind: 'list', origin });
    return this.#toTask(row);
  }

  /**
   * Moves a task to `index` within `status`, renumbering the column it left
   * and the one it joined. Moving it to Done with `subtasks: 'done'` also
   * moves every open task inside it to the end of Done, in board order.
   * Returns every task whose status or position changed.
   */
  move(
    id: string,
    status: TaskStatus,
    index: number,
    origin?: unknown,
    subtasks: SubtasksOnDone = 'open',
  ): Task[] {
    const changed = this.#db.transaction((tx) => {
      const task = this.#require(id, tx);
      const changed = new Map<string, TaskRow>();
      this.#place(task, status, index, changed, tx);
      if (status === 'done' && subtasks === 'done') {
        const open = descendantsOf(this.#nodes(tx), id).map((node) => node.id);
        const rows = tx
          .select()
          .from(tasks)
          .where(inArray(tasks.id, open))
          .all()
          .filter((row) => row.status !== 'done')
          .sort(
            (a, b) =>
              STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
              a.position - b.position,
          );
        for (const row of rows) {
          this.#place(
            this.#require(row.id, tx),
            'done',
            Number.MAX_SAFE_INTEGER,
            changed,
            tx,
          );
        }
      }
      const labels = this.#labelsOf([...changed.keys()], tx);
      return [...changed.values()].map((row) =>
        toTask(row, labels.get(row.id)),
      );
    });
    // Dropping a task back where it was changes nothing to tell anyone.
    if (changed.length > 0) this.#emit({ kind: 'list', origin });
    return changed;
  }

  /** Moves one task within a transaction, noting every row that changed. */
  #place(
    task: TaskRow,
    status: TaskStatus,
    index: number,
    changed: Map<string, TaskRow>,
    tx: Tx,
  ): void {
    const id = task.id;
    const target = this.#column(status, tx).filter((row) => row.id !== id);
    target.splice(Math.min(index, target.length), 0, { ...task, status });
    const renumber = (rows: TaskRow[], column: TaskStatus) => {
      rows.forEach((row, position) => {
        // The moved task is compared with where it was, not where it goes.
        const was = row.id === id ? task : row;
        if (was.position === position && was.status === column) return;
        const updatedAt = now();
        // Only the moved task changes status; it is done from this moment.
        const doneAt =
          column !== 'done'
            ? null
            : was.status === 'done'
              ? was.doneAt
              : updatedAt;
        tx.update(tasks)
          .set({ status: column, position, doneAt, updatedAt })
          .where(eq(tasks.id, row.id))
          .run();
        changed.set(row.id, {
          ...row,
          status: column,
          position,
          doneAt,
          updatedAt,
        });
      });
    };
    if (task.status !== status) {
      renumber(
        this.#column(task.status, tx).filter((row) => row.id !== id),
        task.status,
      );
    }
    renumber(target, status);
  }

  /** Refuses a kind and parent that would break the epic, task, subtask chain. */
  #checkPlacement(
    id: string,
    next: { kind: TaskKind; parentId: string | null },
    tx: Tx,
  ): void {
    const problem = placementProblem(this.#nodes(tx), id, next);
    if (problem) throw new TaskError(problem);
  }

  /** Every task's place in the hierarchy. */
  #nodes(tx: Tx): TaskNode[] {
    return tx
      .select({
        id: tasks.id,
        number: tasks.number,
        kind: tasks.kind,
        parentId: tasks.parentId,
      })
      .from(tasks)
      .all()
      .map(({ number, ...node }) => ({ ...node, key: `T-${number}` }));
  }

  delete(id: string, origin?: unknown): string {
    this.#db.transaction((tx) => {
      const task = this.#require(id, tx);
      // The description goes with it (foreign key cascade).
      tx.delete(tasks).where(eq(tasks.id, id)).run();
      this.#column(task.status, tx).forEach((row, position) => {
        if (row.position !== position) {
          tx.update(tasks)
            .set({ position, updatedAt: now() })
            .where(eq(tasks.id, row.id))
            .run();
        }
      });
    });
    this.#emit({ kind: 'list', origin });
    return id;
  }

  /** The description's merged Yjs state. */
  load(id: string): Uint8Array {
    const doc = this.#db
      .select({ state: taskDocs.state })
      .from(taskDocs)
      .where(eq(taskDocs.taskId, id))
      .get();
    if (!doc) throw new TaskError('Task not found');
    return new Uint8Array(doc.state);
  }

  /** Merges an update from an editor into the stored description. */
  applyUpdate(id: string, update: Uint8Array, origin?: unknown): string {
    const updatedAt = this.#db.transaction((tx) => {
      const stored = tx
        .select({ state: taskDocs.state })
        .from(taskDocs)
        .where(eq(taskDocs.taskId, id))
        .get();
      if (!stored) throw new TaskError('Task not found');
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, new Uint8Array(stored.state));
        try {
          Y.applyUpdate(doc, update);
        } catch {
          throw new TaskError('Not a valid Yjs update');
        }
        const updatedAt = now();
        tx.update(taskDocs)
          .set({ state: Buffer.from(Y.encodeStateAsUpdate(doc)) })
          .where(eq(taskDocs.taskId, id))
          .run();
        tx.update(tasks).set({ updatedAt }).where(eq(tasks.id, id)).run();
        return updatedAt;
      } finally {
        doc.destroy();
      }
    });
    this.#emit({ kind: 'description', id, update, origin });
    return updatedAt;
  }

  #toTask(row: TaskRow, tx: Tx = this.#db): Task {
    return toTask(row, this.#labelsOf([row.id], tx).get(row.id));
  }

  /** Label ids per task (all tasks, or just `ids`), each by label name. */
  #labelsOf(ids?: readonly string[], tx: Tx = this.#db): Map<string, string[]> {
    const query = tx
      .select({
        taskId: taskLabelLinks.taskId,
        labelId: taskLabels.id,
        name: taskLabels.name,
      })
      .from(taskLabelLinks)
      .innerJoin(taskLabels, eq(taskLabels.id, taskLabelLinks.labelId));
    const rows = (
      ids ? query.where(inArray(taskLabelLinks.taskId, [...ids])) : query
    )
      .all()
      .sort(byName);
    const map = new Map<string, string[]>();
    for (const row of rows) {
      const list = map.get(row.taskId);
      if (list) list.push(row.labelId);
      else map.set(row.taskId, [row.labelId]);
    }
    return map;
  }

  /** The tasks with `status`, in order. */
  #column(status: TaskStatus, tx: Tx = this.#db): TaskRow[] {
    return tx
      .select()
      .from(tasks)
      .where(eq(tasks.status, status))
      .orderBy(asc(tasks.position))
      .all();
  }

  /** The next task number. Kept in a counter, so a deleted key never returns. */
  #takeNumber(tx: Tx): number {
    const stored = tx
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, NEXT_NUMBER_KEY))
      .get();
    const number = stored ? Number(stored.value) : 1;
    tx.insert(workspaceMeta)
      .values({ key: NEXT_NUMBER_KEY, value: String(number + 1) })
      .onConflictDoUpdate({
        target: workspaceMeta.key,
        set: { value: String(number + 1) },
      })
      .run();
    return number;
  }

  /**
   * Takes every task out of a project that is being deleted, inside the
   * caller's transaction.
   */
  releaseProject(projectId: string, tx: Tx, origin?: unknown): void {
    const released = tx
      .update(tasks)
      .set({ projectId: null, updatedAt: now() })
      .where(eq(tasks.projectId, projectId))
      .returning({ id: tasks.id })
      .all();
    if (released.length > 0) this.#emit({ kind: 'list', origin });
  }

  /** Throws unless project `id` exists; null (no project) always does. */
  #requireProject(id: string | null, tx: Tx): void {
    if (id === null) return;
    const row = tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, id))
      .get();
    if (!row) throw new TaskError('Project not found');
  }

  #require(id: string, tx: Tx = this.#db): TaskRow {
    const row = tx.select().from(tasks).where(eq(tasks.id, id)).get();
    if (!row) throw new TaskError('Task not found');
    return row;
  }
}

/** The colour fewest labels have, first in palette order on a tie. */
function leastUsed(colors: readonly LabelColor[]): LabelColor {
  const counts = new Map<LabelColor, number>();
  for (const color of colors) counts.set(color, (counts.get(color) ?? 0) + 1);
  // Gray is the quiet fallback, so it comes last.
  const order = [...LABEL_COLORS.filter((c) => c !== 'gray'), 'gray' as const];
  let best: LabelColor = order[0] ?? 'gray';
  for (const color of order) {
    if ((counts.get(color) ?? 0) < (counts.get(best) ?? 0)) best = color;
  }
  return best;
}
