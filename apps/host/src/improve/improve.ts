import type {
  AgentRun,
  ImproveStatus,
  RunHarness,
  Task,
} from '@ariadne/contracts';
import { inArray } from 'drizzle-orm';
import { join } from 'node:path';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { addText } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';
import {
  folderExists,
  normalizeFolder,
  type ProjectStore,
} from '../projects.ts';
import { RpcError } from '../rpc.ts';
import type { StartRun } from '../runs/runs.ts';
import type { TaskStore } from '../tasks/store.ts';
import { DocPages, readCapped } from './docs.ts';
import { improvePrompt, taskTitle } from './prompt.ts';

/** Something the user can fix, such as a folder that is not Ariadne's. */
export class ImproveError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

/** The built-in project's name and icon when it is made. */
export const ARIADNE_PROJECT = { name: 'Ariadne', icon: '🧵' };

const PROJECT_KEY = 'improve.project';
const FOLDER_KEY = 'improve.folder';

/** What a clone's `package.json` is called. */
const PACKAGE_NAME = 'ariadne';

/** The part of agent runs improving needs: starting one. */
export interface StartsRuns {
  start(params: StartRun): Promise<AgentRun>;
}

/**
 * Lets agents improve Ariadne itself: a built-in project linked to the
 * user's clone of its source, its docs as pages, and ideas that become a
 * task with a queued run on it. The run works on its own branch and ends
 * in the usual review, which opens the pull request.
 */
export class ImproveAriadne {
  readonly #db: WorkspaceDb;
  readonly #projects: ProjectStore;
  readonly #tasks: TaskStore;
  readonly #runs: StartsRuns;
  readonly #docs: DocPages;

  constructor(options: {
    db: WorkspaceDb;
    projects: ProjectStore;
    pages: PageStore;
    tasks: TaskStore;
    runs: StartsRuns;
  }) {
    this.#db = options.db;
    this.#projects = options.projects;
    this.#tasks = options.tasks;
    this.#runs = options.runs;
    this.#docs = new DocPages(options.db, options.pages);
  }

  /**
   * The Ariadne project and its source folder. The folder counts only while
   * the project still links it; the user may have unlinked or deleted it.
   */
  status(): ImproveStatus {
    const { project, folder } = this.#stored();
    const linked = project
      ? this.#projects.list().find((p) => p.id === project)
      : undefined;
    if (!linked) return { projectId: null, folder: null };
    const there =
      folder !== undefined && linked.folders.some((f) => f.path === folder);
    return { projectId: linked.id, folder: there ? folder : null };
  }

  /**
   * Chooses the clone runs improve: it must hold Ariadne's `package.json`.
   * Makes the Ariadne project, or links the one there is to this folder in
   * place of the old one, then brings the docs in.
   */
  async setFolder(path: string): Promise<ImproveStatus> {
    const folder = normalizeFolder(path);
    if (!(await folderExists(folder)))
      throw new ImproveError(`The folder ${folder} is not there`);
    if (!(await isAriadneSource(folder)))
      throw new ImproveError(
        'That folder does not hold Ariadne’s source. Choose the folder you cloned Ariadne into, the one with its package.json.',
      );
    const { projectId } = this.status();
    let id: string;
    if (projectId === null) {
      id = this.#projects.create(ARIADNE_PROJECT.name, ARIADNE_PROJECT.icon, [
        folder,
      ]).id;
    } else {
      id = projectId;
      const old = this.#stored().folder;
      this.#projects.addFolder(id, folder);
      if (old !== undefined && old !== folder)
        this.#projects.removeFolder(id, old);
    }
    this.#remember(id, folder);
    await this.#syncDocs(id, folder);
    return this.status();
  }

  /**
   * Files `idea` as a task in the Ariadne project, in progress, and queues
   * a run on it in the source folder. A run that cannot start takes its
   * task back out, so a failed start leaves nothing behind.
   */
  async start(
    idea: string,
    harness: RunHarness,
  ): Promise<{ task: Task; run: AgentRun }> {
    const { projectId, folder } = this.status();
    if (projectId === null || folder === null)
      throw new ImproveError('Choose the folder of Ariadne’s source first');
    await this.#syncDocs(projectId, folder);
    const task = this.#tasks.add(taskTitle(idea), {
      status: 'doing',
      projectId,
    });
    this.#tasks.writeDescription(task.id, (doc) => addText(doc, idea, 'end'));
    try {
      const run = await this.#runs.start({
        projectId,
        folder,
        taskId: task.id,
        prompt: improvePrompt(idea, task.key),
        harness,
        permissionMode: 'acceptEdits',
        queue: true,
      });
      return { task: this.#tasks.get(task.id), run };
    } catch (error) {
      this.#tasks.delete(task.id);
      throw error;
    }
  }

  /** Brings the docs in; a docs problem never fails the folder or the run. */
  async #syncDocs(projectId: string, folder: string): Promise<void> {
    try {
      await this.#docs.sync(projectId, folder);
    } catch (error) {
      console.warn('[host] could not bring in Ariadne’s docs', error);
    }
  }

  #stored(): { project?: string; folder?: string } {
    const rows = this.#db
      .select()
      .from(workspaceMeta)
      .where(inArray(workspaceMeta.key, [PROJECT_KEY, FOLDER_KEY]))
      .all();
    const value = (key: string) => rows.find((row) => row.key === key)?.value;
    const project = value(PROJECT_KEY);
    const folder = value(FOLDER_KEY);
    return {
      ...(project === undefined ? {} : { project }),
      ...(folder === undefined ? {} : { folder }),
    };
  }

  #remember(projectId: string, folder: string): void {
    this.#db.transaction((tx) => {
      for (const [key, value] of [
        [PROJECT_KEY, projectId],
        [FOLDER_KEY, folder],
      ] as const) {
        tx.insert(workspaceMeta)
          .values({ key, value })
          .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
          .run();
      }
    });
  }
}

/** True when `folder` holds a `package.json` named `ariadne`. */
async function isAriadneSource(folder: string): Promise<boolean> {
  const text = await readCapped(join(folder, 'package.json'), 100_000);
  if (text === undefined) return false;
  try {
    const parsed: unknown = JSON.parse(text);
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'name' in parsed &&
      parsed.name === PACKAGE_NAME
    );
  } catch {
    return false; // Not JSON, or cut short: not Ariadne's.
  }
}
