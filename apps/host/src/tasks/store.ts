import {
  descendantsOf,
  localDay,
  type CustomFieldValue,
  type LabelColor,
  type Task,
  type TaskKind,
  type TaskLabel,
  type TaskPriority,
  type TaskRepeat,
  type TaskSearchHit,
  type TaskStatus,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import type { ListChanges } from '../list-changes.ts';
import { taskDocs, taskLabels, tasks } from '../db/schema.ts';
import {
  changeLabel,
  findLabel,
  insertLabel,
  MAX_LABELS,
} from './store/labels.ts';
import { filterTasks, type TaskFilter } from './store/filter.ts';
import {
  countBelow,
  endPosition,
  moveTask,
  type TaskMove,
} from './store/move.ts';
import {
  inheritedSprint,
  leaveClosedSprints,
  sprintChange,
} from './store/sprint.ts';
import { SprintStore } from './sprints.ts';
import { CustomFieldStore } from './custom-fields.ts';
import { TaskTrash } from './trash.ts';
import { TaskActivityLog } from './activity/log.ts';
import { TaskComments } from './comments.ts';
import { insideOf, labelled, reachOfFields } from './activity/reach.ts';
import { TaskSearch, type TaskSearchScope } from './search.ts';
import { writeValues } from './store/field-values.ts';
import { replaceLinks, setBlock } from './store/blocks.ts';
import { taskListChanges } from './store/changes.ts';
import {
  loadDescription,
  mergeDescription,
  withDoc,
} from './store/description.ts';
import { loadAround, loadTasks } from './store/load.ts';
import { openRepeating, repeatFinished } from './store/repeat.ts';
import { hasDueReminders, takeDueReminders } from './store/reminders.ts';
import {
  checkPlacement,
  placementChange,
  type PlacementFields,
} from './store/placement.ts';
import {
  replaceLabels,
  requireProject,
  requireTask,
  takeNumber,
} from './store/queries.ts';
import {
  boardOrder,
  byName,
  now,
  plainChanges,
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
export interface TaskFields extends PlacementFields {
  priority?: TaskPriority | undefined;
  dueDate?: string | null | undefined;
  labels?: readonly string[] | undefined;
  /** The sprint, which must be open; null puts it back in the backlog. */
  sprintId?: string | null | undefined;
  /** Custom field values by field id; null clears one. */
  fieldValues?: Readonly<Record<string, CustomFieldValue | null>> | undefined;
  /** Every task that blocks it; replaces the whole set. */
  blockedBy?: readonly string[] | undefined;
  /** Every task it blocks; replaces the whole set. */
  blocks?: readonly string[] | undefined;
  /** How it repeats once done; null stops it. */
  repeat?: TaskRepeat | null | undefined;
  /** When to remind the user, an ISO time; null clears it. */
  remindAt?: string | null | undefined;
}

/** Where a new task goes in the epic, task, subtask chain. */
export interface TaskPlacement {
  kind?: TaskKind | undefined;
  parentId?: string | null | undefined;
  /** Without a parent; a task inside one takes its parent's project. */
  projectId?: string | null | undefined;
}

type NewTaskFields = 'priority' | 'dueDate' | 'repeat' | 'remindAt';
/** A task for `add`: its place and fields, with labels given by name. */
export interface NewTask
  extends TaskPlacement, Pick<TaskFields, NewTaskFields> {
  status?: TaskStatus | undefined;
  /** Label names; ones that do not exist yet are made. */
  labels?: readonly string[] | undefined;
}

/** Tasks and their descriptions, stored in the workspace database. */
export class TaskStore {
  #db: WorkspaceDb;
  #listeners = new Set<(change: TaskChange) => void>();
  /** The sprints tasks are pulled into; their changes are task changes. */
  readonly sprints: SprintStore;
  /** The custom fields of each project; their changes are task changes. */
  readonly fields: CustomFieldStore;
  /** Deleted tasks, until restored or deleted for good. */
  readonly trash: TaskTrash;
  /** What happened to each task, and who did it. */
  readonly activity: TaskActivityLog;
  /** Comments on tasks, which their activity shows. */
  readonly comments: TaskComments;
  #search: TaskSearch;
  /** Which tasks each list change touched, for `tasks.changed`. */
  readonly changes: ListChanges<Task>;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.changes = taskListChanges(db);
    const changed = (origin: unknown) => this.#emit({ kind: 'list', origin });
    this.activity = new TaskActivityLog(db);
    this.sprints = new SprintStore(db, changed, this.activity);
    this.fields = new CustomFieldStore(db, changed, this.activity);
    this.trash = new TaskTrash(db, changed, this.activity);
    this.comments = new TaskComments(db, changed, this.activity);
    this.#search = new TaskSearch(db);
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
   * list changes are sent once. Its changes to a task make one activity
   * entry.
   */
  hold<T>(work: () => T): T {
    if (this.#held) return work();
    return this.activity.action(() => this.#holdEvents(work));
  }

  #holdEvents<T>(work: () => T): T {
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
    const rows = this.#db.select().from(tasks).all().sort(boardOrder);
    const all = loadTasks(this.#db, rows, true);
    return filter ? filterTasks(all, filter) : all;
  }

  get(id: string): Task {
    return this.#toTask(requireTask(this.#db, id));
  }

  /** How many tasks come before task `id` in its status. */
  indexOf(id: string): number {
    const { status, position } = requireTask(this.#db, id);
    return countBelow(this.#db, status, id, position);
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
    const number = Number(key.slice(2));
    const row = this.#db
      .select()
      .from(tasks)
      .where(eq(tasks.number, number))
      .get();
    return row && this.#toTask(row);
  }

  /** Tasks matching `query` by key or words (see `TaskSearch.search`). */
  search(query: string, scope: TaskSearchScope): TaskSearchHit[] {
    return this.#search.search(query, scope);
  }

  /** The tasks `ids` and the tasks one step from them (see `loadAround`). */
  around(ids: readonly string[]): Task[] {
    return loadAround(this.#db, ids);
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
      const watched = this.activity.watch(tx, reachOfFields(tx, id, fields));
      const placement = placementChange(tx, before, fields);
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
      Object.assign(set, plainChanges(before, fields));
      const labelsChanged =
        fields.labels !== undefined && replaceLabels(tx, id, fields.labels);
      const valuesChanged =
        fields.fieldValues !== undefined &&
        writeValues(
          tx,
          {
            taskId: id,
            // Null is a move out of every project, not "unchanged".
            projectId:
              set.projectId !== undefined ? set.projectId : before.projectId,
          },
          fields.fieldValues,
        );
      const blocksChanged = replaceLinks(tx, id, fields);
      if (
        Object.keys(set).length === 0 &&
        !labelsChanged &&
        !valuesChanged &&
        !blocksChanged
      )
        return undefined;
      tx.update(tasks)
        .set({ ...set, updatedAt: now() })
        .where(eq(tasks.id, id))
        .run();
      this.activity.record(tx, watched, origin);
      return this.#toTask(requireTask(tx, id), tx);
    });
    if (!task) return this.get(id);
    this.#emit({ kind: 'list', origin });
    return task;
  }

  /**
   * Makes `blockerId` block `blockedId`, or stops it. A task cannot block
   * itself, nor a task that blocks it. Returns the blocked task.
   */
  setBlock(
    link: { blockerId: string; blockedId: string },
    blocks: boolean,
    origin?: unknown,
  ): Task {
    const changed = this.#db.transaction((tx) => {
      requireTask(tx, link.blockerId);
      requireTask(tx, link.blockedId);
      const watched = this.activity.watch(tx, Object.values(link));
      if (!setBlock(tx, link, blocks)) return false;
      this.activity.record(tx, watched, origin);
      tx.update(tasks)
        .set({ updatedAt: now() })
        .where(eq(tasks.id, link.blockedId))
        .run();
      return true;
    });
    if (changed) this.#emit({ kind: 'list', origin });
    return this.get(link.blockedId);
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
    const deleted = this.#db.transaction((tx) =>
      this.activity.around(tx, labelled(tx, id), origin, () =>
        tx
          .delete(taskLabels)
          .where(eq(taskLabels.id, id))
          .returning({ id: taskLabels.id })
          .get(),
      ),
    );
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
        checkPlacement(tx, id, { kind, parentId });
      }
      const project =
        parentId !== null ? requireTask(tx, parentId).projectId : projectId;
      if (parentId === null) requireProject(tx, project);
      const row: TaskRow = {
        id,
        number: takeNumber(tx),
        title,
        status,
        position: endPosition(tx, status),
        priority: 'none',
        dueDate: null,
        kind,
        parentId,
        doneAt: status === 'done' ? now() : null,
        projectId: project,
        sprintId: inheritedSprint(tx, parentId) ?? null,
        repeat: null,
        remindAt: null,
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
      this.activity.created(tx, [id], origin);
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
    const {
      status = 'todo',
      priority,
      dueDate,
      labels,
      repeat,
      remindAt,
      ...placement
    } = task;
    return this.hold(() => {
      // Labels first: one that cannot be made leaves no task behind.
      const ids = labels && this.labelIds(labels, origin);
      const created = this.create(title, status, origin, placement);
      const fields = { priority, dueDate, labels: ids, repeat, remindAt };
      if (Object.values(fields).every((value) => value === undefined))
        return created;
      return this.setFields(created.id, fields, origin);
    });
  }

  rename(id: string, title: string, origin?: unknown): Task {
    const row = this.#db.transaction((tx) => {
      const watched = this.activity.watch(tx, [requireTask(tx, id).id]);
      tx.update(tasks)
        .set({ title, updatedAt: now() })
        .where(eq(tasks.id, id))
        .run();
      this.activity.record(tx, watched, origin);
      return requireTask(tx, id);
    });
    this.#emit({ kind: 'list', origin });
    return this.#toTask(row);
  }

  /**
   * Moves a task within or between statuses. Moving it to Done with
   * `subtasks: 'done'` also moves every open task inside it to the end of
   * Done, in board order. A repeating task that moves to Done leaves its
   * next copy at the end of To do. Returns every task whose status or
   * position changed, then the copies.
   */
  move(id: string, to: TaskMove, origin?: unknown): Task[] {
    const changed = this.#db.transaction((tx) => {
      const repeating =
        to.status === 'done' ? openRepeating(tx) : new Set<string>();
      const inside = to.subtasks === 'done' ? insideOf(tx, id) : [];
      const watched = this.activity.watch(tx, [id, ...inside]);
      const moved = leaveClosedSprints(tx, moveTask(tx, id, to));
      const { rows, copiedFrom } = repeatFinished(tx, moved, {
        repeating,
        today: localDay(),
      });
      this.activity.recordMove(tx, watched, copiedFrom, origin);
      return loadTasks(tx, rows);
    });
    // Dropping a task back where it was changes nothing to tell anyone.
    if (changed.length > 0) this.#emit({ kind: 'list', origin });
    return changed;
  }

  /** Whether a reminder is due at `at`. */
  hasDueReminders(at: Date): boolean {
    return hasDueReminders(this.#db, at.toISOString());
  }

  /**
   * Clears every reminder due at `at`, once, and returns the tasks they were
   * on that are not done.
   */
  takeReminders(at: Date): Task[] {
    const { taken, rows } = this.#db.transaction((tx) => {
      const due = takeDueReminders(tx, at.toISOString());
      return { taken: due.taken, rows: loadTasks(tx, due.open) };
    });
    if (taken > 0) this.#emit({ kind: 'list', origin: undefined });
    return rows;
  }

  /**
   * Deletes a task for good, at once; tasks inside it move to the top. For
   * taking back a task something just made: what the user deletes goes to
   * the `trash`.
   */
  delete(id: string, origin?: unknown): string {
    this.#db.transaction((tx) => {
      requireTask(tx, id);
      // The description goes with it (foreign key cascade).
      tx.delete(tasks).where(eq(tasks.id, id)).run();
      this.activity.forget(tx, [id]);
    });
    this.#emit({ kind: 'list', origin });
    return id;
  }

  /** The description's merged Yjs state. */
  load(id: string): Uint8Array {
    return loadDescription(this.#db, id);
  }

  /** Reads the description through `read`, on a document thrown away after. */
  readDescription<T>(id: string, read: (doc: Y.Doc) => T): T {
    return withDoc(this.load(id), read);
  }

  /** Changes the description with `edit` and stores what it changed. */
  writeDescription(
    id: string,
    edit: (doc: Y.Doc) => void,
    origin?: unknown,
  ): void {
    const update = withDoc(this.load(id), (doc) => {
      const before = Y.encodeStateVector(doc);
      edit(doc);
      return Y.encodeStateAsUpdate(doc, before);
    });
    this.applyUpdate(id, update, origin);
  }

  /** Merges an update from an editor into the stored description. */
  applyUpdate(id: string, update: Uint8Array, origin?: unknown): string {
    const updatedAt = this.#db.transaction((tx) =>
      mergeDescription(tx, id, update),
    );
    this.#emit({ kind: 'description', id, update, origin });
    return updatedAt;
  }

  #toTask(row: TaskRow, tx: Tx = this.#db): Task {
    return loadTasks(tx, [row])[0] ?? toTask(row);
  }

  /**
   * Takes every task out of a project that is being deleted, inside the
   * caller's transaction.
   */
  releaseProject(projectId: string, tx: Tx, origin?: unknown): void {
    const inProject = eq(tasks.projectId, projectId);
    const ids = tx.select({ id: tasks.id }).from(tasks).where(inProject).all();
    const watched = this.activity.watch(
      tx,
      ids.map((row) => row.id),
    );
    tx.update(tasks)
      .set({ projectId: null, updatedAt: now() })
      .where(inProject)
      .run();
    this.activity.record(tx, watched, origin);
    if (ids.length > 0) this.#emit({ kind: 'list', origin });
  }
}
