import {
  descendantsOf,
  placementProblem,
  type LabelColor,
  type Task,
  type TaskKind,
  type TaskLabel,
  type TaskPriority,
  type TaskStatus,
} from '@ariadne/contracts';
import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { taskDocs, taskLabels, tasks } from '../db/schema.ts';
import { pageText } from '../search.ts';
import {
  changeLabel,
  findLabel,
  insertLabel,
  MAX_LABELS,
} from './store/labels.ts';
import { filterTasks, type TaskFilter } from './store/filter.ts';
import { moveTask, type TaskMove } from './store/move.ts';
import {
  inheritedSprint,
  leaveClosedSprints,
  sprintChange,
} from './store/sprint.ts';
import { SprintStore } from './sprints.ts';
import {
  column,
  labelsOf,
  nodes,
  replaceLabels,
  requireProject,
  requireTask,
  takeNumber,
} from './store/queries.ts';
import {
  boardOrder,
  byName,
  now,
  TaskError,
  toLabel,
  toTask,
  type TaskRow,
  type Tx,
} from './store/rows.ts';

export { MAX_LABELS, TaskError };
export type { TaskFilter, TaskMove };

/** A change to tasks, for telling clients. `origin` made it and is not told. */
export type TaskChange =
  | { kind: 'list'; origin: unknown }
  | { kind: 'description'; id: string; update: Uint8Array; origin: unknown };

/** The fields `setFields` changes; any left out stay as they are. */
export interface TaskFields {
  priority?: TaskPriority | undefined;
  dueDate?: string | null | undefined;
  labels?: readonly string[] | undefined;
  /** Making a task an epic takes it out of its parent, unless one is given. */
  kind?: TaskKind | undefined;
  /** The epic or task to sit inside; null takes it out. */
  parentId?: string | null | undefined;
  /** The project; null takes it out of any. */
  projectId?: string | null | undefined;
  /** The sprint, which must be open; null puts it back in the backlog. */
  sprintId?: string | null | undefined;
}

/** Where a new task goes in the epic, task, subtask chain. */
export interface TaskPlacement {
  kind?: TaskKind | undefined;
  parentId?: string | null | undefined;
  /** Without a parent; a task inside one takes its parent's project. */
  projectId?: string | null | undefined;
}

/** A task for `add`: its place and fields, with labels given by name. */
export interface NewTask extends TaskPlacement {
  status?: TaskStatus | undefined;
  priority?: TaskPriority | undefined;
  dueDate?: string | null | undefined;
  /** Label names; ones that do not exist yet are made. */
  labels?: readonly string[] | undefined;
}

/** Tasks and their descriptions, stored in the workspace database. */
export class TaskStore {
  #db: WorkspaceDb;
  #listeners = new Set<(change: TaskChange) => void>();
  /** The sprints tasks are pulled into; their changes are task changes. */
  readonly sprints: SprintStore;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.sprints = new SprintStore(db, (origin) =>
      this.#emit({ kind: 'list', origin }),
    );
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
    let listSent = false;
    for (const change of held) {
      if (change.kind !== 'list') this.#emit(change);
      else if (!listSent) {
        listSent = true;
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

  /** Every task in board order (by status, then position), or those passing `filter`. */
  list(filter?: TaskFilter): Task[] {
    const labels = labelsOf(this.#db);
    const all = this.#db
      .select()
      .from(tasks)
      .all()
      .sort(boardOrder)
      .map((row) => toTask(row, labels.get(row.id)));
    return filter ? filterTasks(all, filter) : all;
  }

  get(id: string): Task {
    return this.#toTask(requireTask(this.#db, id));
  }

  /** Finds a task by key (any case, `T-01` works too) or id. */
  find(ref: string): Task {
    const wanted = ref.trim();
    const task = /^t-\d+$/i.test(wanted)
      ? this.#withKey(wanted)
      : this.#withId(wanted);
    if (!task) throw new TaskError(`No task ${wanted}`);
    return task;
  }

  #withId(id: string): Task | undefined {
    const row = this.#db.select().from(tasks).where(eq(tasks.id, id)).get();
    return row && this.#toTask(row);
  }

  #withKey(key: string): Task | undefined {
    const handle = `T-${Number(key.slice(2))}`;
    return this.list().find((task) => task.key === handle);
  }

  /**
   * Tasks whose key, title or description holds every word of `query`, in
   * board order. A key (`T-12`) finds exactly that task, not T-120 as well.
   */
  search(
    query: string,
    { limit, projectId }: { limit: number; projectId?: string | undefined },
  ): Task[] {
    const inScope = (task: Task) =>
      projectId === undefined || task.projectId === projectId;
    if (/^\s*t-\d+\s*$/i.test(query)) {
      const task = this.#withKey(query.trim());
      return task && inScope(task) ? [task] : [];
    }
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits: Task[] = [];
    for (const task of this.list()) {
      if (!inScope(task)) continue;
      // Descriptions are read only when the key and title are not enough.
      const short = `${task.key} ${task.title}`.toLowerCase();
      const rest = words.filter((word) => !short.includes(word));
      if (rest.length > 0) {
        const body = this.readDescription(task.id, pageText).toLowerCase();
        if (!rest.every((word) => body.includes(word))) continue;
      }
      hits.push(task);
      if (hits.length >= limit) break;
    }
    return hits;
  }

  /** The tasks inside task `id`, at any depth, that are not done. */
  openInside(id: string): Task[] {
    return descendantsOf(this.list(), id).filter((t) => t.status !== 'done');
  }

  /**
   * Sets a task's fields. `labels` replaces the whole set; every id must be a
   * label that exists. A parent brings its own project, and a task's subtasks
   * follow it into another project and, while open, into another sprint.
   */
  setFields(id: string, fields: TaskFields, origin?: unknown): Task {
    const task = this.#db.transaction((tx) => {
      const before = requireTask(tx, id);
      const placement = this.#placementChange(tx, before, fields);
      const set: Partial<TaskRow> = {
        ...placement,
        ...sprintChange(tx, before, {
          kind: fields.kind ?? before.kind,
          // A new parent brings its sprint, unless one is asked for.
          sprintId:
            fields.sprintId !== undefined
              ? fields.sprintId
              : inheritedSprint(tx, placement.parentId),
        }),
      };
      if (fields.priority !== undefined && fields.priority !== before.priority)
        set.priority = fields.priority;
      if (fields.dueDate !== undefined && fields.dueDate !== before.dueDate)
        set.dueDate = fields.dueDate;
      const labelsChanged =
        fields.labels !== undefined && replaceLabels(tx, id, fields.labels);
      if (Object.keys(set).length === 0 && !labelsChanged) return undefined;
      tx.update(tasks)
        .set({ ...set, updatedAt: now() })
        .where(eq(tasks.id, id))
        .run();
      return this.#toTask(requireTask(tx, id), tx);
    });
    if (!task) return this.get(id);
    this.#emit({ kind: 'list', origin });
    return task;
  }

  /** The kind, parent and project `fields` give task `before`, checked. */
  #placementChange(
    tx: Tx,
    before: TaskRow,
    fields: TaskFields,
  ): Partial<Pick<TaskRow, 'kind' | 'parentId' | 'projectId'>> {
    const kind = fields.kind ?? before.kind;
    const next = this.#nextParent(tx, before, fields);
    const { parentId } = next;
    const change: Partial<Pick<TaskRow, 'kind' | 'parentId' | 'projectId'>> =
      {};
    if (kind !== before.kind || parentId !== before.parentId) {
      this.#checkPlacement(tx, before.id, { kind, parentId });
      if (kind !== before.kind) change.kind = kind;
      if (parentId !== before.parentId) change.parentId = parentId;
    }
    // A parent brings its own project.
    const projectId =
      parentId === null ? next.projectId : requireTask(tx, parentId).projectId;
    if (projectId !== before.projectId) {
      change.projectId = projectId;
      const inside = descendantsOf(nodes(tx), before.id).map((n) => n.id);
      if (inside.length > 0) {
        tx.update(tasks)
          .set({ projectId, updatedAt: now() })
          .where(inArray(tasks.id, inside))
          .run();
      }
    }
    return change;
  }

  /** The parent and project `fields` ask for, before checking the chain. */
  #nextParent(
    tx: Tx,
    before: TaskRow,
    fields: TaskFields,
  ): { parentId: string | null; projectId: string | null } {
    // An epic sits at the top, so making one takes it out of its parent.
    let parentId =
      fields.parentId !== undefined
        ? fields.parentId
        : fields.kind === 'epic'
          ? null
          : before.parentId;
    let projectId = before.projectId;
    if (fields.projectId !== undefined && fields.projectId !== projectId) {
      requireProject(tx, fields.projectId);
      projectId = fields.projectId;
      // A parent in another project would split the tree: leave it.
      if (
        parentId !== null &&
        fields.parentId === undefined &&
        requireTask(tx, parentId).projectId !== projectId
      )
        parentId = null;
    }
    return { parentId, projectId };
  }

  /** Every label, by name. */
  labels(): TaskLabel[] {
    return this.#db.select().from(taskLabels).all().sort(byName).map(toLabel);
  }

  /** The label called `name`, ignoring case, if there is one. */
  findLabel(name: string): TaskLabel | undefined {
    return findLabel(this.#db, name);
  }

  /**
   * Adds a label, or returns the one already called `name` (ignoring case).
   * Without a colour, takes the least used one.
   */
  createLabel(name: string, color?: LabelColor, origin?: unknown): TaskLabel {
    const { label, created } = this.#db.transaction((tx) =>
      insertLabel(tx, name, color),
    );
    if (created) this.#emit({ kind: 'list', origin });
    return label;
  }

  /** The ids of the labels called `names`, making the ones that are missing. */
  labelIds(names: readonly string[], origin?: unknown): string[] {
    return names.map((name) => this.createLabel(name, undefined, origin).id);
  }

  /** Renames or recolours a label. A name another label has is refused. */
  updateLabel(
    id: string,
    fields: { name?: string | undefined; color?: LabelColor | undefined },
    origin?: unknown,
  ): TaskLabel {
    const label = this.#db.transaction((tx) => changeLabel(tx, id, fields));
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
        this.#checkPlacement(tx, id, { kind, parentId });
      }
      const project =
        parentId !== null ? requireTask(tx, parentId).projectId : projectId;
      if (parentId === null) requireProject(tx, project);
      const row: TaskRow = {
        id,
        number: takeNumber(tx),
        title,
        status,
        position: column(tx, status).length,
        priority: 'none',
        dueDate: null,
        kind,
        parentId,
        doneAt: status === 'done' ? now() : null,
        projectId: project,
        sprintId: inheritedSprint(tx, parentId) ?? null,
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

  /**
   * Adds a task with its fields, the way agents and the AI make them, and
   * tells listeners once.
   */
  add(title: string, task: NewTask = {}, origin?: unknown): Task {
    const { status = 'todo', priority, dueDate, labels, ...placement } = task;
    return this.hold(() => {
      // Labels first: one that cannot be made leaves no task behind.
      const ids = labels && this.labelIds(labels, origin);
      const created = this.create(title, status, origin, placement);
      if (priority === undefined && dueDate === undefined && ids === undefined)
        return created;
      return this.setFields(
        created.id,
        { priority, dueDate, labels: ids },
        origin,
      );
    });
  }

  rename(id: string, title: string, origin?: unknown): Task {
    // `all()`, not `get()`: Drizzle types `get()` after `returning()` as
    // always finding a row, so the check below would look unnecessary.
    const [row] = this.#db
      .update(tasks)
      .set({ title, updatedAt: now() })
      .where(eq(tasks.id, id))
      .returning()
      .all();
    if (!row) throw new TaskError('Task not found');
    this.#emit({ kind: 'list', origin });
    return this.#toTask(row);
  }

  /**
   * Moves a task within or between statuses. Moving it to Done with
   * `subtasks: 'done'` also moves every open task inside it to the end of
   * Done, in board order. Returns every task whose status or position changed.
   */
  move(id: string, to: TaskMove, origin?: unknown): Task[] {
    const changed = this.#db.transaction((tx) => {
      const rows = leaveClosedSprints(tx, moveTask(tx, id, to));
      const labels = labelsOf(
        tx,
        rows.map((row) => row.id),
      );
      return rows.map((row) => toTask(row, labels.get(row.id)));
    });
    // Dropping a task back where it was changes nothing to tell anyone.
    if (changed.length > 0) this.#emit({ kind: 'list', origin });
    return changed;
  }

  /** Refuses a kind and parent that would break the epic, task, subtask chain. */
  #checkPlacement(
    tx: Tx,
    id: string,
    next: { kind: TaskKind; parentId: string | null },
  ): void {
    const problem = placementProblem(nodes(tx), id, next);
    if (problem) throw new TaskError(problem);
  }

  delete(id: string, origin?: unknown): string {
    this.#db.transaction((tx) => {
      const task = requireTask(tx, id);
      // The description goes with it (foreign key cascade).
      tx.delete(tasks).where(eq(tasks.id, id)).run();
      column(tx, task.status).forEach((row, position) => {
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

  /** Reads the description through `read`, on a document thrown away after. */
  readDescription<T>(id: string, read: (doc: Y.Doc) => T): T {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, this.load(id));
      return read(doc);
    } finally {
      doc.destroy();
    }
  }

  /** Changes the description with `edit` and stores what it changed. */
  writeDescription(
    id: string,
    edit: (doc: Y.Doc) => void,
    origin?: unknown,
  ): void {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, this.load(id));
      const before = Y.encodeStateVector(doc);
      edit(doc);
      this.applyUpdate(id, Y.encodeStateAsUpdate(doc, before), origin);
    } finally {
      doc.destroy();
    }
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
    return toTask(row, labelsOf(tx, [row.id]).get(row.id));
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
}
