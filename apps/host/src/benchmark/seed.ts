import { basename, join } from 'node:path';
import type { WorkspaceDb } from '../db/index.ts';
import type { Workspace } from '../workspace.ts';
import { seedActivity } from './parts/activity.ts';
import { seedDatabase } from './parts/database.ts';
import { codeNameAt, fileAt, makeFolder, textFileAt } from './parts/folders.ts';
import { seedPages } from './parts/pages.ts';
import { seedTasks } from './parts/tasks.ts';
import { seedUsage } from './parts/usage.ts';
import { wordAt } from './parts/words.ts';
import { SEEDED, type WorkspaceSizes } from './sizes.ts';

export interface SeedOptions {
  db: WorkspaceDb;
  workspace: Pick<
    Workspace,
    'pages' | 'tasks' | 'projects' | 'files' | 'databases'
  >;
  sizes: WorkspaceSizes;
  /**
   * Where the linked folders are made, one subfolder per size. Without it
   * the workspace links no folders.
   */
  foldersRoot?: string | undefined;
  now?: Date | undefined;
}

/** What the benchmark needs to find in a seeded workspace. */
export interface SeededWorkspace {
  longPageId: string;
  /** Titles of a few ordinary pages, to open. */
  pageTitles: string[];
  /** The project with the linked folders, the first in the list. */
  filesProjectId: string;
  folders: string[];
  /** File names spread over the largest folder, for searches to find. */
  folderFileNames: string[];
  /**
   * Code names spread over the text inside the largest folder, each held
   * by one file of it, for searches inside files to find. A smaller folder
   * holds the first files' names too, as its files are made the same way.
   */
  folderCodeNames: string[];
  /** The big database (`BIG_DATABASE`). */
  databaseId: string;
}

function makeFolders(root: string | undefined, sizes: WorkspaceSizes) {
  if (root === undefined) return [];
  return sizes.folderFiles.map((count) => {
    const folder = join(root, `files-${count}`);
    makeFolder(folder, count);
    return folder;
  });
}

/**
 * Fills an empty workspace with `sizes`, through the host's own stores, so
 * every rule they keep holds for the seeded content too (runs, which no
 * store makes finished, go in as rows). Each kind goes in one transaction:
 * the sizes in #651 take about two minutes.
 */
export function seedWorkspace({
  db,
  workspace,
  sizes,
  foldersRoot,
  now = new Date(),
}: SeedOptions): SeededWorkspace {
  const { pages, tasks, projects, files, databases } = workspace;
  const folders = makeFolders(foldersRoot, sizes);
  const projectIds = db.transaction(() =>
    Array.from(
      { length: sizes.projects },
      (_, at) =>
        projects.create(
          at === 0 ? SEEDED.filesProject : `${wordAt(at)} project`,
          '',
          at === 0 ? folders : [],
        ).id,
    ),
  );
  const seeded = db.transaction(() =>
    seedPages({ pages, files, sizes, projectIds }),
  );
  pages.flushHistory();
  const today = now.toISOString().slice(0, 10);
  db.transaction(() => seedTasks({ tasks, sizes, projectIds, today }));
  const filesProjectId = projectIds[0] ?? null;
  db.transaction(() =>
    seedActivity({
      db,
      sizes,
      folder: folders[0] ?? foldersRoot ?? '/',
      projectId: filesProjectId,
      now,
    }),
  );
  db.transaction(() => seedUsage(db, sizes.usageEntries, now));
  const databaseId = seedDatabase(
    { pages, databases },
    { rows: sizes.databaseRows, properties: sizes.databaseProperties },
  );
  pages.flushHistory();
  const largest = folders.length > 0 ? (sizes.folderFiles[0] ?? 0) : 0;
  const spread = [0.1, 0.3, 0.5, 0.7, 0.9]
    .map((share) => Math.floor(largest * share))
    .filter((at) => at < largest);
  return {
    longPageId: seeded.longPageId,
    pageTitles: seeded.sampleTitles,
    filesProjectId: filesProjectId ?? '',
    folders,
    folderFileNames: spread.map((at) => basename(fileAt(at))),
    folderCodeNames: spread.map((at) => codeNameAt(textFileAt(at))),
    databaseId,
  };
}
