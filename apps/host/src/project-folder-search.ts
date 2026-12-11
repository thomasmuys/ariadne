import { leftOutRuleFor, MAX_LEFT_OUT_RULES } from '@ariadne/contracts';
import { asc, eq } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { projectFolders, projects, workspaceMeta } from './db/schema.ts';
import type { FolderInside } from './project-files/browse.ts';
import { LeftOutFolders, type SearchRules } from './project-files/left-out.ts';
import { RpcError } from './rpc.ts';

/*
 * Which linked folders search inside files reads, and what search leaves
 * out of each: a choice and rules per folder, kept with each link in
 * `project_folders` and the same in every project that links the path,
 * and the choice a newly linked folder starts with, kept in
 * `workspace_meta`.
 */

const NEW_FOLDERS_KEY = 'folderSearch.newFolders';

type Reader = Pick<WorkspaceDb, 'select'>;
type Writer = Pick<WorkspaceDb, 'select' | 'update'>;

/** One linked folder, the projects that link it, whether it is read and what it leaves out. */
export interface FolderSearchChoice {
  folder: string;
  on: boolean;
  /** The names of the projects that link it, in switcher order. */
  projects: string[];
  rules: SearchRules;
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
 * The choice and rules a folder being linked starts with: the ones it
 * already has in another project, so a path has one choice everywhere, or
 * else the choice for new folders and no rules.
 */
export function searchChoiceFor(
  db: Reader,
  path: string,
): { searchInside: boolean; leftOut: string[]; searchedGenerated: string[] } {
  const linked = db
    .select({
      searchInside: projectFolders.searchInside,
      leftOut: projectFolders.leftOut,
      searchedGenerated: projectFolders.searchedGenerated,
    })
    .from(projectFolders)
    .where(eq(projectFolders.path, path))
    .get();
  return (
    linked ?? {
      searchInside: searchesNewFolders(db),
      leftOut: [],
      searchedGenerated: [],
    }
  );
}

/** Every linked folder once, in switcher order, with its choice. */
export function folderSearchChoices(db: Reader): FolderSearchChoice[] {
  const rows = db
    .select({
      folder: projectFolders.path,
      on: projectFolders.searchInside,
      leftOut: projectFolders.leftOut,
      searched: projectFolders.searchedGenerated,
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
        rules: { leftOut: row.leftOut, searched: row.searched },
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

/** Each linked folder's rules, by its path. */
export function searchRules(db: Reader): Map<string, SearchRules> {
  return new Map(
    folderSearchChoices(db).map((choice) => [choice.folder, choice.rules]),
  );
}

/** The rules of a folder some project links; refused for any other. */
function rulesOf(db: Reader, folder: string): SearchRules {
  const rules = searchRules(db).get(folder);
  if (!rules)
    throw new RpcError('bad_request', 'No project links that folder.');
  return rules;
}

function writeRules(db: Writer, folder: string, rules: SearchRules): void {
  db.update(projectFolders)
    .set({
      leftOut: [...rules.leftOut],
      searchedGenerated: [...rules.searched],
    })
    .where(eq(projectFolders.path, folder))
    .run();
}

/**
 * Adds a folder or pattern `folder` leaves out of search, or takes one
 * away, in every project that links it. Adding one it has does nothing.
 */
export function setLeftOut(
  db: WorkspaceDb,
  change: { folder: string; rule: string; leftOut: boolean },
): void {
  db.transaction((tx) => {
    changeLeftOut(tx, change);
  });
}

function changeLeftOut(
  tx: Writer,
  { folder, rule, leftOut }: { folder: string; rule: string; leftOut: boolean },
): void {
  const rules = rulesOf(tx, folder);
  const kept = rules.leftOut.filter((each) => each !== rule);
  if (leftOut) {
    if (kept.length >= MAX_LEFT_OUT_RULES)
      throw new RpcError(
        'bad_request',
        `A folder can leave out at most ${MAX_LEFT_OUT_RULES} folders and patterns.`,
      );
    kept.push(rule);
  }
  writeRules(tx, folder, { ...rules, leftOut: kept });
}

/**
 * Searches a generated folder of `folder` (`within`, relative with `/`)
 * after all, or leaves it out again.
 */
export function setGeneratedSearch(
  db: WorkspaceDb,
  change: { folder: string; within: string; searched: boolean },
): void {
  db.transaction((tx) => {
    changeGeneratedSearch(tx, change);
  });
}

function changeGeneratedSearch(
  tx: Writer,
  {
    folder,
    within,
    searched,
  }: { folder: string; within: string; searched: boolean },
): void {
  const rules = rulesOf(tx, folder);
  const folded = within.toLowerCase();
  const kept = rules.searched.filter((each) => each.toLowerCase() !== folded);
  if (searched) {
    if (kept.length >= MAX_LEFT_OUT_RULES)
      throw new RpcError(
        'bad_request',
        `A folder can search at most ${MAX_LEFT_OUT_RULES} generated folders.`,
      );
    kept.push(within);
  }
  writeRules(tx, folder, { ...rules, searched: kept });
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

/**
 * Leave out of search, or search again, on a folder in Files: a generated
 * folder is switched off or on, any other gets or loses its own rule.
 * Searching again is refused while another rule of the user's still
 * leaves the folder out, such as a pattern.
 */
export function leaveOutFolder(
  db: WorkspaceDb,
  { folder, within, generated, leftOut }: FolderInside & { leftOut: boolean },
): void {
  db.transaction((tx) => {
    if (generated)
      changeGeneratedSearch(tx, { folder, within, searched: !leftOut });
    else changeLeftOut(tx, { folder, rule: leftOutRuleFor(within), leftOut });
    if (leftOut) return;
    const still = new LeftOutFolders(rulesOf(tx, folder)).ruleFor(within);
    if (still !== undefined)
      throw new RpcError(
        'bad_request',
        `“${still}” in Settings › Data › Folder search still leaves it out.`,
      );
  });
}
