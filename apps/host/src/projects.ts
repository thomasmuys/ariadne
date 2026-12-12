import {
  AiChoice,
  LabelColor,
  MAX_PROJECT_FOLDERS,
  moveAmongActive,
  type Project,
  type RpcParams,
} from '@ariadne/contracts';
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';
import type { WorkspaceDb } from './db/index.ts';
import { identities } from './db/identities-schema.ts';
import { projectFolders, projects } from './db/schema.ts';
import type { PageStore } from './pages.ts';
import { projectInUse } from './project-in-use.ts';
import { searchChoiceFor } from './project-folder-search.ts';
import { RpcError } from './rpc.ts';
import type { TaskStore } from './tasks/store.ts';

/** A request the client got wrong, such as a missing project. */
export class ProjectError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

type ProjectRow = typeof projects.$inferSelect;
type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

/** A change to projects, for telling clients; `origin` is who made it. */
export interface ProjectChange {
  origin: unknown;
}

/** What `update` can change; fields left out stay as they are. */
type ProjectFields = Omit<RpcParams<'projects.update'>, 'id'>;

const now = () => new Date().toISOString();

/** How long a folder check may take before the folder counts as missing. */
const FOLDER_CHECK_MS = 3000;
/** How long a folder check is trusted before it is made again. */
const FOLDER_RECHECK_MS = 30_000;

/**
 * True when `path` is a folder that exists right now. Asynchronous and
 * capped, since a network share that is gone can block for a long time and
 * must never stall the host.
 */
export async function folderExists(path: string): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      stat(path).then(
        (info) => info.isDirectory(),
        () => false,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), FOLDER_CHECK_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The folder path as stored: absolute on this machine, without `..` parts or
 * a trailing separator. Anything relative is refused, since it would depend
 * on where the host happened to start.
 */
export function normalizeFolder(path: string): string {
  const trimmed = path.trim();
  if (!isAbsolute(trimmed)) {
    throw new ProjectError('A linked folder needs a full path');
  }
  return resolve(trimmed);
}

/**
 * True when `path` is `folder` or lies inside it. Both are normalized. Case
 * is ignored on Windows and macOS, whose file systems usually ignore it too.
 */
export function isInside(
  path: string,
  folder: string,
  ignoreCase = process.platform === 'win32' || process.platform === 'darwin',
  separator: string = sep,
): boolean {
  // macOS often stores names decomposed (NFD); agents send them composed.
  const a = ignoreCase
    ? path.normalize('NFC').toLowerCase()
    : path.normalize('NFC');
  const b = ignoreCase
    ? folder.normalize('NFC').toLowerCase()
    : folder.normalize('NFC');
  if (a === b) return true;
  // A root such as `/` or `C:\` already ends with the separator.
  return a.startsWith(b.endsWith(separator) ? b : b + separator);
}

/** Projects and their linked folders, stored in the workspace database. */
export class ProjectStore {
  #db: WorkspaceDb;
  #pages: PageStore;
  #tasks: TaskStore;
  #listeners = new Set<(change: ProjectChange) => void>();
  /** What the last check of each folder found, and when it was made. */
  #folders = new Map<string, { missing: boolean; at: number }>();
  /** Checks still running, by path. */
  #checks = new Map<string, Promise<void>>();

  constructor(db: WorkspaceDb, pages: PageStore, tasks: TaskStore) {
    this.#db = db;
    this.#pages = pages;
    this.#tasks = tasks;
  }

  /** Calls `listener` after every committed change. Returns an unsubscribe. */
  onChange(listener: (change: ProjectChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(origin: unknown): void {
    for (const listener of this.#listeners) {
      try {
        listener({ origin });
      } catch (error) {
        console.error('[host] project change listener failed', error);
      }
    }
  }

  /** Every project, in switcher order. */
  list(): Project[] {
    const rows = this.#db
      .select()
      .from(projects)
      .orderBy(asc(projects.position))
      .all();
    const folders = this.#foldersOf(rows.map((row) => row.id));
    return rows.map((row) => this.#toProject(row, folders.get(row.id)));
  }

  get(id: string): Project {
    return this.#toProject(this.#require(id));
  }

  /**
   * The projects with a linked folder that holds `path`, such as an agent's
   * working folder, in switcher order. When linked folders nest, only the
   * deepest counts; more than one project means that folder is linked to
   * several. Only compares paths: nothing on disk is read.
   */
  forFolder(path: string): Project[] {
    const target = normalizeFolder(path);
    const rows = this.#db
      .select({
        projectId: projectFolders.projectId,
        path: projectFolders.path,
      })
      .from(projectFolders)
      .innerJoin(projects, eq(projects.id, projectFolders.projectId))
      .orderBy(asc(projects.position))
      .all()
      .filter((row) => isInside(target, row.path));
    const deepest = Math.max(...rows.map((row) => row.path.length));
    const ids = new Set(
      rows
        .filter((row) => row.path.length === deepest)
        .map((row) => row.projectId),
    );
    return [...ids].map((id) => this.get(id));
  }

  create(
    name: string,
    icon = '',
    folders: readonly string[] = [],
    origin?: unknown,
  ): Project {
    return this.add({ name, icon, folders }, origin);
  }

  add(
    fields: Pick<ProjectFields, 'icon' | 'description' | 'color'> & {
      name: string;
      folders?: readonly string[];
    },
    origin?: unknown,
  ): Project {
    const {
      name,
      icon = '',
      description = '',
      color = null,
      folders = [],
    } = fields;
    const paths = [...new Set(folders.map(normalizeFolder))];
    if (paths.length > MAX_PROJECT_FOLDERS) {
      throw new ProjectError(
        `A project can link at most ${MAX_PROJECT_FOLDERS} folders`,
      );
    }
    const row = this.#db.transaction((tx) => {
      const last = tx
        .select({ value: max(projects.position) })
        .from(projects)
        .get();
      const row: ProjectRow = {
        id: randomUUID(),
        name: name.trim(),
        icon: icon.trim(),
        description: description.trim(),
        color,
        pinned: false,
        position: (last?.value ?? -1) + 1,
        aiProvider: null,
        aiModel: null,
        identityId: null,
        cloudRuns: false,
        codexCloudRuns: false,
        archivedAt: null,
        createdAt: now(),
        updatedAt: now(),
      };
      tx.insert(projects).values(row).run();
      if (paths.length > 0) {
        tx.insert(projectFolders)
          .values(
            paths.map((path, position) => ({
              projectId: row.id,
              path,
              position,
              ...searchChoiceFor(tx, path),
            })),
          )
          .run();
      }
      return row;
    });
    this.#emit(origin);
    return this.#toProject(row);
  }

  /**
   * Renames a project, changes its icon, colour, pin, AI model, identity
   * or leave to send runs to the cloud, or archives or restores it; fields
   * left out stay, `ai: null` clears the model and `color: null` goes back
   * to the colour from its name. Archiving keeps its place in the order, so
   * a restore puts it back where it was.
   */
  update(id: string, fields: ProjectFields, origin?: unknown): Project {
    const before = this.#require(id);
    if (fields.identityId != null) this.#requireIdentity(fields.identityId);
    const set = changedFields(before, fields);
    if (Object.keys(set).length === 0) return this.#toProject(before);
    const [row] = this.#db
      .update(projects)
      .set({ ...set, updatedAt: now() })
      .where(eq(projects.id, id))
      .returning()
      .all();
    if (!row) throw new ProjectError('Project not found');
    this.#emit(origin);
    return this.#toProject(row);
  }

  /**
   * Moves a project to `index` among the projects not archived (past the
   * end means last) and returns them all in their new order. Archived
   * projects keep their places among the others. Pinned projects show
   * first in the rail whatever their position.
   */
  move(id: string, index: number, origin?: unknown): Project[] {
    const moved = this.#db.transaction((tx) => {
      if (this.#require(id, tx).archivedAt !== null)
        throw new ProjectError('Restore the project before moving it');
      const all = tx
        .select()
        .from(projects)
        .orderBy(asc(projects.position))
        .all();
      const rows = moveAmongActive(all, id, index);
      if (!rows) return false;
      rows.forEach((each, position) => {
        if (each.position === position) return;
        tx.update(projects)
          .set({ position })
          .where(eq(projects.id, each.id))
          .run();
      });
      return true;
    });
    if (moved) this.#emit(origin);
    return this.list();
  }

  /** Links a folder at the end of the project's list. */
  addFolder(id: string, path: string, origin?: unknown): Project {
    const folder = normalizeFolder(path);
    const added = this.#db.transaction((tx) => {
      this.#require(id, tx);
      const linked = this.#foldersOf([id], tx).get(id) ?? [];
      if (linked.includes(folder)) return false;
      if (linked.length >= MAX_PROJECT_FOLDERS) {
        throw new ProjectError(
          `A project can link at most ${MAX_PROJECT_FOLDERS} folders`,
        );
      }
      const last = tx
        .select({ value: max(projectFolders.position) })
        .from(projectFolders)
        .where(eq(projectFolders.projectId, id))
        .get();
      tx.insert(projectFolders)
        .values({
          projectId: id,
          path: folder,
          position: (last?.value ?? -1) + 1,
          ...searchChoiceFor(tx, folder),
        })
        .run();
      tx.update(projects)
        .set({ updatedAt: now() })
        .where(eq(projects.id, id))
        .run();
      return true;
    });
    if (added) this.#emit(origin);
    return this.get(id);
  }

  /** Unlinks a folder; the folder on disk is not touched. */
  removeFolder(id: string, path: string, origin?: unknown): Project {
    this.#require(id);
    // Compare as stored, but also as given, so an odd path saved by an
    // older version can still be removed.
    const candidates = [path];
    try {
      candidates.push(normalizeFolder(path));
    } catch {
      // Not a full path: only an exact match can remove it.
    }
    const removed = this.#db.transaction((tx) => {
      const rows = tx
        .select()
        .from(projectFolders)
        .where(eq(projectFolders.projectId, id))
        .orderBy(asc(projectFolders.position))
        .all();
      const target = rows.find((row) => candidates.includes(row.path));
      if (!target) return false;
      tx.delete(projectFolders)
        .where(
          and(
            eq(projectFolders.projectId, id),
            eq(projectFolders.path, target.path),
          ),
        )
        .run();
      rows
        .filter((row) => row !== target)
        .forEach((row, position) => {
          if (row.position === position) return;
          tx.update(projectFolders)
            .set({ position })
            .where(
              and(
                eq(projectFolders.projectId, id),
                eq(projectFolders.path, row.path),
              ),
            )
            .run();
        });
      tx.update(projects)
        .set({ updatedAt: now() })
        .where(eq(projects.id, id))
        .run();
      return true;
    });
    if (removed) this.#emit(origin);
    return this.get(id);
  }

  removeIfUnused(id: string, origin: unknown): void {
    if (projectInUse(this.#db, this.get(id)))
      throw new ProjectError(
        'the project is in use. Undo its pages and tasks first, or manage it in Settings',
      );
    this.delete(id, origin);
  }

  /**
   * Deletes a project. Its pages move to the end of the pages in no
   * project, and its tasks stay where they are, in no project.
   */
  delete(id: string, origin?: unknown): string {
    this.#pages.hold(() =>
      this.#tasks.hold(() =>
        this.#db.transaction((tx) => {
          this.#require(id, tx);
          this.#pages.releaseProject(id, tx, origin);
          this.#tasks.releaseProject(id, tx, origin);
          // Linked folders go with it (foreign key cascade).
          tx.delete(projects).where(eq(projects.id, id)).run();
          tx.select()
            .from(projects)
            .orderBy(asc(projects.position))
            .all()
            .forEach((row, position) => {
              if (row.position !== position) {
                tx.update(projects)
                  .set({ position })
                  .where(eq(projects.id, row.id))
                  .run();
              }
            });
        }),
      ),
    );
    this.#emit(origin);
    return id;
  }

  /**
   * Moves the projects that work as identity `id` to the default identity,
   * once it is deleted.
   */
  clearIdentity(id: string, origin?: unknown): void {
    const moved = this.#db
      .update(projects)
      .set({ identityId: null })
      .where(eq(projects.identityId, id))
      .run().changes;
    if (moved > 0) this.#emit(origin);
  }

  #requireIdentity(id: string): void {
    const found = this.#db
      .select({ id: identities.id })
      .from(identities)
      .where(eq(identities.id, id))
      .get();
    if (!found) throw new ProjectError('That identity was deleted');
  }

  /** Throws unless project `id` exists; null always does. */
  requireOrNull(id: string | null, tx: Tx = this.#db): void {
    if (id !== null) this.#require(id, tx);
  }

  #toProject(row: ProjectRow, folders?: readonly string[]): Project {
    const paths = folders ?? this.#foldersOf([row.id]).get(row.id) ?? [];
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      icon: row.icon,
      color: colorOf(row.color),
      pinned: row.pinned,
      position: row.position,
      folders: paths.map((path) => ({ path, missing: this.#missing(path) })),
      ai: aiChoiceOf(row),
      identityId: row.identityId,
      cloudRuns: row.cloudRuns,
      codexCloudRuns: row.codexCloudRuns,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /**
   * Whether `path` was missing when last checked; unchecked counts as there.
   * Starts a check in the background when the last one is old, and tells
   * clients when the answer changed.
   */
  #missing(path: string): boolean {
    const known = this.#folders.get(path);
    if (
      (!known || Date.now() - known.at > FOLDER_RECHECK_MS) &&
      !this.#checks.has(path)
    ) {
      const check = folderExists(path).then((exists) => {
        this.#checks.delete(path);
        this.#folders.set(path, { missing: !exists, at: Date.now() });
        if ((known?.missing ?? false) !== !exists) this.#emit(undefined);
      });
      this.#checks.set(path, check);
    }
    return known?.missing ?? false;
  }

  /** Waits for the folder checks running now. For tests. */
  async folderChecks(): Promise<void> {
    await Promise.all(this.#checks.values());
  }

  /** Each project's folder paths, in the order they were linked. */
  #foldersOf(
    ids: readonly string[],
    tx: Pick<WorkspaceDb, 'select'> = this.#db,
  ): Map<string, string[]> {
    const result = new Map<string, string[]>();
    if (ids.length === 0) return result;
    const rows = tx
      .select()
      .from(projectFolders)
      .where(inArray(projectFolders.projectId, [...ids]))
      .orderBy(asc(projectFolders.position))
      .all();
    for (const row of rows) {
      const list = result.get(row.projectId) ?? [];
      list.push(row.path);
      result.set(row.projectId, list);
    }
    return result;
  }

  #require(id: string, tx: Pick<WorkspaceDb, 'select'> = this.#db): ProjectRow {
    const row = tx.select().from(projects).where(eq(projects.id, id)).get();
    if (!row) throw new ProjectError('Project not found');
    return row;
  }
}

/** The columns `fields` change, compared with the stored `before`. */
function changedFields(
  before: ProjectRow,
  fields: ProjectFields,
): Partial<ProjectRow> {
  const set: Partial<ProjectRow> = {};
  for (const key of ['name', 'icon', 'description'] as const) {
    const value = fields[key]?.trim();
    if (value !== undefined && value !== before[key]) set[key] = value;
  }
  if (fields.color !== undefined && fields.color !== before.color)
    set.color = fields.color;
  for (const key of ['pinned', 'cloudRuns', 'codexCloudRuns'] as const) {
    const value = fields[key];
    if (value !== undefined && value !== before[key]) set[key] = value;
  }
  if (
    fields.identityId !== undefined &&
    fields.identityId !== before.identityId
  )
    set.identityId = fields.identityId;
  return {
    ...set,
    ...changedAi(before, fields.ai),
    ...changedArchive(before, fields.archived),
  };
}

/** The archive column `archived` changes: archived now, or back in use. */
function changedArchive(
  before: ProjectRow,
  archived: boolean | undefined,
): Partial<ProjectRow> {
  if (archived === undefined || archived === (before.archivedAt !== null))
    return {};
  return { archivedAt: archived ? now() : null };
}

/** The AI model columns `ai` changes; `null` clears them. */
function changedAi(
  before: ProjectRow,
  ai: AiChoice | null | undefined,
): Partial<ProjectRow> {
  if (ai === undefined) return {};
  const { provider = null, model = null } = ai ?? {};
  if (provider === before.aiProvider && model === before.aiModel) return {};
  return { aiProvider: provider, aiModel: model };
}

/** A stored tile colour, or null for one the app picks from the name. */
function colorOf(stored: string | null): LabelColor | null {
  const parsed = LabelColor.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/**
 * A project's stored AI model, or null for none. A provider a later version
 * no longer knows counts as none rather than breaking the project list.
 */
function aiChoiceOf(row: ProjectRow): AiChoice | null {
  const parsed = AiChoice.safeParse({
    provider: row.aiProvider,
    model: row.aiModel,
  });
  return parsed.success ? parsed.data : null;
}
