import {
  MAX_COUNTED_SHARED_FILES,
  SHARED_FOLDERS_PARENT,
  type SharedFolderState,
} from '@ariadne/contracts';
import { and, eq, isNotNull } from 'drizzle-orm';
import { mkdir, opendir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { WorkspaceDb } from '../db/index.ts';
import { projectContext } from '../db/project-context-schema.ts';
import { PendingDeletes } from '../shared-files/pending-deletes.ts';
import {
  folderExists,
  isInside,
  normalizeFolder,
  ProjectError,
  type ProjectStore,
} from '../projects.ts';

/** How long counting a shared folder's files may take before the tile goes without. */
const COUNT_MS = 2_000;

/** Longest folder name a new shared folder gets from its project's name. */
const MAX_NAME_CHARS = 80;

/** Most names `<name> 2`, `<name> 3`… tried for a new shared folder. */
const MAX_TRIES = 100;

/** Names Windows keeps for devices, which no folder may have. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/**
 * A folder name for project `name` that every system takes: without the
 * characters Windows refuses, control characters, or a dot or space at the
 * end, and not a device name.
 */
export function folderNameFor(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex -- control characters are what it removes
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_CHARS)
    .replace(/[. ]+$/, '');
  if (!cleaned) return 'Project';
  return RESERVED.test(cleaned) ? `${cleaned} project` : cleaned;
}

/** A shared folder as a run gets it. */
export interface RunSharedFolder {
  path: string;
  /** It was there when last looked at (before the run started). */
  present: boolean;
}

/**
 * When a file came into the folder: made or copied in. A file moved in
 * from the same disk keeps its birth time, so it doesn't count as new.
 */
export function addedAt(info: {
  birthtimeMs: number;
  ctimeMs: number;
}): number {
  // Linux file systems without a birth time report 0: the last change is
  // the best there is.
  return info.birthtimeMs > 0 ? info.birthtimeMs : info.ctimeMs;
}

/** Files stated side by side while counting new ones. */
const STAT_BATCH = 64;

interface Counted {
  files: number;
  more: boolean;
  /** Files added after `since`. */
  newFiles: number;
}

/**
 * How many files `folder` holds, links not followed, up to `max`, and how
 * many came in after `since` (none counted when null). Paths `skip` names
 * (deletes waiting for the trash) are left out.
 */
async function countFiles(options: {
  folder: string;
  max: number;
  until: number;
  since: number | null;
  skip: (path: string) => boolean;
}): Promise<Counted | undefined> {
  const { max, until, since, skip } = options;
  const counted: Counted = { files: 0, more: false, newFiles: 0 };
  // Files to stat for their birth, a batch at a time side by side.
  let batch: string[] = [];
  const statBatch = async () => {
    if (since === null || batch.length === 0) return;
    const fresh = await Promise.all(batch.map((path) => isNew(path, since)));
    counted.newFiles += fresh.filter(Boolean).length;
    batch = [];
  };
  const folders = [options.folder];
  for (let next = folders.pop(); next !== undefined; next = folders.pop()) {
    let dir;
    try {
      dir = await opendir(next);
    } catch {
      continue; // A folder it may not read counts as empty.
    }
    for await (const entry of dir) {
      if (Date.now() > until) {
        await dir.close().catch(() => {});
        return undefined;
      }
      const path = join(next, entry.name);
      if (skip(path)) continue;
      if (entry.isDirectory()) folders.push(path);
      else if (entry.isFile()) {
        counted.files++;
        batch.push(path);
        if (batch.length >= STAT_BATCH) await statBatch();
        if (counted.files >= max) {
          await dir.close().catch(() => {});
          await statBatch();
          return { ...counted, more: true };
        }
      }
    }
  }
  await statBatch();
  return counted;
}

async function isNew(path: string, since: number): Promise<boolean> {
  const info = await stat(path).catch(() => undefined);
  return info !== undefined && addedAt(info) > since;
}

/**
 * Each project's shared folder (#1181): a real folder on the computer that
 * the user and every agent run in the project read and write. The host
 * keeps its path only; the files are the user's, and nothing here deletes
 * one. A project with no linked folder runs its agents there.
 */
export class SharedFolders {
  readonly #db: WorkspaceDb;
  readonly #projects: Pick<ProjectStore, 'get'>;
  readonly #documents: string;
  readonly #data: string | undefined;
  readonly #countMs: number;
  /** Whether each shared folder was there when last looked at, by path. */
  readonly #present = new Map<string, boolean>();
  /** Deletes still in their Undo time, hidden from lists and counts. */
  readonly deletes: PendingDeletes;
  /** Called when a shared folder or its search changes. */
  readonly #listeners = new Set<() => void>();

  constructor({
    db,
    projects,
    documentsFolder = join(homedir(), 'Documents'),
    dataFolder,
    countMs = COUNT_MS,
    now = Date.now,
  }: {
    db: WorkspaceDb;
    projects: Pick<ProjectStore, 'get'>;
    /** Where new shared folders go, under `Ariadne`: the user's Documents. */
    documentsFolder?: string | undefined;
    /** The host's own data, which no agent may write to. */
    dataFolder?: string | undefined;
    countMs?: number;
    now?: () => number;
  }) {
    this.#db = db;
    this.#projects = projects;
    this.#documents = documentsFolder;
    this.#data = dataFolder;
    this.#countMs = countMs;
    this.deletes = new PendingDeletes(now);
  }

  /** Project `projectId`'s shared folder, whether it is there or not. */
  pathOf(projectId: string): string | null {
    return this.#row(projectId)?.path ?? null;
  }

  #row(projectId: string) {
    return this.#db
      .select({
        path: projectContext.sharedFolder,
        seenAt: projectContext.sharedSeenAt,
        search: projectContext.sharedSearch,
      })
      .from(projectContext)
      .where(eq(projectContext.projectId, projectId))
      .get();
  }

  /**
   * When the user last opened the project's shared files list, in ms; null
   * before the first time, when nothing counts as new.
   */
  seenAt(projectId: string): number | null {
    const at = this.#row(projectId)?.seenAt;
    return at ? Date.parse(at) : null;
  }

  /** The user opened the list at `at`: files after it count as new. */
  seen(projectId: string, at: Date): void {
    this.#projects.get(projectId);
    const sharedSeenAt = at.toISOString();
    this.#db
      .insert(projectContext)
      .values({ projectId, sharedSeenAt })
      .onConflictDoUpdate({
        target: projectContext.projectId,
        set: { sharedSeenAt },
      })
      .run();
  }

  /** Calls `listener` after a shared folder or its search changes, until the returned function is called. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }

  /** **Search inside shared files**. */
  setSearch(projectId: string, on: boolean): void {
    this.#projects.get(projectId);
    this.#db
      .insert(projectContext)
      .values({ projectId, sharedSearch: on })
      .onConflictDoUpdate({
        target: projectContext.projectId,
        set: { sharedSearch: on },
      })
      .run();
    this.#tell();
  }

  /** Every shared folder whose text search reads, with its project. */
  searched(): { projectId: string; path: string }[] {
    return this.#db
      .select({
        projectId: projectContext.projectId,
        path: projectContext.sharedFolder,
      })
      .from(projectContext)
      .where(
        and(
          isNotNull(projectContext.sharedFolder),
          eq(projectContext.sharedSearch, true),
        ),
      )
      .all()
      .flatMap(({ projectId, path }) =>
        path === null ? [] : [{ projectId, path }],
      );
  }

  /** Every project's shared folder path, for opening its files. */
  allPaths(): string[] {
    return this.#db
      .select({ path: projectContext.sharedFolder })
      .from(projectContext)
      .where(isNotNull(projectContext.sharedFolder))
      .all()
      .flatMap(({ path }) => (path === null ? [] : [path]));
  }

  /**
   * The project's shared folder, looked at on disk now; its files are
   * counted unless `count` is false.
   */
  async state(projectId: string, count = true): Promise<SharedFolderState> {
    this.#projects.get(projectId);
    const row = this.#row(projectId);
    const path = row?.path ?? null;
    if (!row || path === null) return { projectId, state: 'none' };
    const searchInside = row.search;
    if (!(await this.#look(path)))
      return { projectId, state: 'missing', path, searchInside };
    const counted = count
      ? await countFiles({
          folder: path,
          max: MAX_COUNTED_SHARED_FILES,
          until: Date.now() + this.#countMs,
          since: this.seenAt(projectId),
          skip: (each) => this.deletes.hides(each),
        })
      : undefined;
    return {
      projectId,
      state: 'ready',
      path,
      files: counted?.files ?? null,
      more: counted?.more ?? false,
      newFiles: counted?.newFiles ?? 0,
      searchInside,
    };
  }

  /**
   * Makes the project a shared folder in `Documents/Ariadne` and shares it;
   * with one that is missing, makes it again where it was.
   */
  async make(projectId: string): Promise<SharedFolderState> {
    const project = this.#projects.get(projectId);
    const current = this.pathOf(projectId);
    const path =
      current ?? (await this.#freePath(project.name, this.#takenBy(projectId)));
    // Made again only where it was: a folder on a drive that is not
    // connected would be made on the system disk under its mount point.
    if (
      current !== null &&
      !isInside(current, this.#parent()) &&
      !(await folderExists(dirname(current)))
    )
      throw new ProjectError(
        `The folder ${dirname(current)} is not there either. Connect its drive, or choose a folder.`,
      );
    try {
      await mkdir(path, { recursive: true });
    } catch (error) {
      throw new ProjectError(
        `Could not make the folder ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (current === null) this.#store(projectId, path);
    return this.state(projectId);
  }

  /**
   * Shares `path`, a folder that is there, or stops sharing any (`null`).
   * The files stay where they are either way.
   */
  async set(
    projectId: string,
    path: string | null,
  ): Promise<SharedFolderState> {
    this.#projects.get(projectId);
    if (path === null) {
      this.#store(projectId, null);
      return this.state(projectId);
    }
    const folder = normalizeFolder(path);
    if (!this.#sharable(folder))
      throw new ProjectError(
        'Agents would write all over that folder. Choose or make a folder of its own.',
      );
    if (!(await folderExists(folder)))
      throw new ProjectError(`The folder ${folder} is not there`);
    this.#store(projectId, folder);
    return this.state(projectId);
  }

  /**
   * Where a restore puts back a shared folder a backup holds, kept at
   * `path` for project `name`: there again when it is a folder this
   * workspace already shares, or one in `Documents/Ariadne`, and it or its
   * parent is there (the same computer); or else a new folder in
   * `Documents/Ariadne` (another computer, a drive not connected). A backup
   * sits in a folder others can write to, so a path it names that this
   * workspace never shared is never written to. `taken` are the folders the
   * same restore already placed.
   */
  async restorePlace(
    path: string,
    name: string,
    taken: readonly string[],
  ): Promise<string> {
    const overlaps = taken.some(
      (other) => isInside(path, other) || isInside(other, path),
    );
    const known =
      isAbsolute(path) &&
      (isInside(path, this.#parent()) ||
        this.#db
          .select({ id: projectContext.projectId })
          .from(projectContext)
          .where(eq(projectContext.sharedFolder, path))
          .get() !== undefined);
    if (
      !overlaps &&
      known &&
      this.#sharable(path) &&
      ((await folderExists(path)) || (await folderExists(dirname(path))))
    )
      return path;
    return this.#freePath(name, taken);
  }

  /** Looks again whether the project's shared folder is there, for `forRun`. */
  async check(projectId: string): Promise<void> {
    const path = this.pathOf(projectId);
    if (path !== null) await this.#look(path);
  }

  /**
   * The project's shared folder for a run starting now, and whether it was
   * there when last looked at (`check` looks again); undefined for none.
   */
  forRun(projectId: string | null): RunSharedFolder | undefined {
    if (projectId === null) return undefined;
    const path = this.pathOf(projectId);
    if (path === null) return undefined;
    return { path, present: this.#present.get(path) ?? true };
  }

  /** `Documents/Ariadne`, where each project's own folder is made. */
  #parent(): string {
    return join(this.#documents, SHARED_FOLDERS_PARENT);
  }

  /**
   * Whether agents may be given `folder` to write in: not a drive's root,
   * the home folder or any folder above it, the folder holding every
   * project's shared folder, or anything holding or inside Ariadne's data.
   */
  #sharable(folder: string): boolean {
    if (dirname(folder) === folder) return false;
    if (isInside(homedir(), folder)) return false;
    if (isInside(this.#parent(), folder)) return false;
    const data = this.#data;
    return (
      data === undefined || !(isInside(folder, data) || isInside(data, folder))
    );
  }

  async #look(path: string): Promise<boolean> {
    const there = await folderExists(path);
    this.#present.set(path, there);
    return there;
  }

  #store(projectId: string, path: string | null): void {
    // Forget whether the old folder was there, so the cache stays one
    // entry per shared folder.
    const old = this.pathOf(projectId);
    if (old !== null && old !== path) this.#present.delete(old);
    this.#db
      .insert(projectContext)
      .values({ projectId, sharedFolder: path })
      .onConflictDoUpdate({
        target: projectContext.projectId,
        set: { sharedFolder: path },
      })
      .run();
    this.#tell();
  }

  /** Every other project's shared folder. */
  #takenBy(projectId: string): string[] {
    return this.#db
      .select({
        projectId: projectContext.projectId,
        path: projectContext.sharedFolder,
      })
      .from(projectContext)
      .where(isNotNull(projectContext.sharedFolder))
      .all()
      .flatMap((row) =>
        row.projectId !== projectId && row.path !== null ? [row.path] : [],
      );
  }

  /**
   * `Documents/Ariadne/<name>`, or `<name> 2` and on when that is a file or
   * holds, or is inside, one of the `taken` folders.
   */
  async #freePath(name: string, taken: readonly string[]): Promise<string> {
    const parent = this.#parent();
    const base = folderNameFor(name);
    for (let n = 1; n <= MAX_TRIES; n++) {
      const path = join(parent, n === 1 ? base : `${base} ${n}`);
      if (taken.some((other) => isInside(path, other) || isInside(other, path)))
        continue;
      const info = await stat(path).catch(() => undefined);
      if (!info || info.isDirectory()) return path;
    }
    throw new ProjectError(
      `Every name like ${base} is taken in ${parent}. Choose a folder instead.`,
    );
  }
}
