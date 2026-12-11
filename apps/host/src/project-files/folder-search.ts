import { asc, eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { projectFolders, projects, workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';

/*
 * Which linked folders search inside files reads: a choice per folder,
 * kept with each link in `project_folders`, and the choice a newly linked
 * folder starts with, kept in `workspace_meta`.
 */

const NEW_FOLDERS_KEY = 'folderSearch.newFolders';

type Reader = Pick<WorkspaceDb, 'select'>;

/** One linked folder, the projects that link it, and whether it is read. */
export interface FolderSearchChoice {
  folder: string;
  on: boolean;
  /** The names of the projects that link it, in switcher order. */
  projects: string[];
}

/** Whether folders linked from now on are read (on unless switched off). */
export function searchesNewFolders(db: Reader): boolean {
  const row = db
    .select({ value: workspaceMeta.value })
    .from(workspaceMeta)
    .where(eq(workspaceMeta.key, NEW_FOLDERS_KEY))
    .get();
  return row?.value !== 'off';
}

export function setSearchesNewFolders(db: WorkspaceDb, on: boolean): void {
  const value = on ? 'on' : 'off';
  db.insert(workspaceMeta)
    .values({ key: NEW_FOLDERS_KEY, value })
    .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
    .run();
}

/**
 * The choice a folder being linked starts with: the one it already has in
 * another project, so a path has one choice everywhere, or else the choice
 * for new folders.
 */
export function searchInsideFor(db: Reader, path: string): boolean {
  const linked = db
    .select({ on: projectFolders.searchInside })
    .from(projectFolders)
    .where(eq(projectFolders.path, path))
    .get();
  return linked?.on ?? searchesNewFolders(db);
}

/** Every linked folder once, in switcher order, with its choice. */
export function folderSearchChoices(db: Reader): FolderSearchChoice[] {
  const rows = db
    .select({
      folder: projectFolders.path,
      on: projectFolders.searchInside,
      project: projects.name,
    })
    .from(projectFolders)
    .innerJoin(projects, eq(projects.id, projectFolders.projectId))
    .orderBy(asc(projects.position), asc(projectFolders.position))
    .all();
  const byFolder = new Map<string, FolderSearchChoice>();
  for (const row of rows) {
    const known = byFolder.get(row.folder);
    if (known) {
      known.projects.push(row.project);
      // Older links may disagree; any one that reads the folder wins.
      known.on ||= row.on;
    } else
      byFolder.set(row.folder, {
        folder: row.folder,
        on: row.on,
        projects: [row.project],
      });
  }
  return [...byFolder.values()];
}

/** Paths that search inside files reads. */
export function searchedFolders(db: Reader): string[] {
  return folderSearchChoices(db)
    .filter((choice) => choice.on)
    .map((choice) => choice.folder);
}

/** Switches reading a linked folder on or off, in every project that links it. */
export function setFolderSearch(
  db: WorkspaceDb,
  folder: string,
  on: boolean,
): void {
  const changed = db
    .update(projectFolders)
    .set({ searchInside: on })
    .where(eq(projectFolders.path, folder))
    .returning({ path: projectFolders.path })
    .all();
  if (changed.length === 0)
    throw new RpcError('bad_request', 'No project links that folder.');
}
