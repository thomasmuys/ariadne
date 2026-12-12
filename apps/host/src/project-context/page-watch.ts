import type { PageStore } from '../pages.ts';
import type { ProjectStore } from '../projects.ts';

/** What a project page watch tells about each project. */
export interface ProjectPageWatch<T> {
  /** Notes that clients just heard `data` for the project, so it isn't told again. */
  heard(projectId: string, data: T): void;
  /** Stops listening and drops what it noted. */
  stop(): void;
}

/**
 * Tells clients when a project's page of one kind (its Instructions or its
 * Memory page) changes: written to, made, renamed, trashed or restored.
 * One pass per pause, however many pages changed, and only projects whose
 * state as `read` gives it differs from what clients last heard.
 */
export function watchProjectPages<T>({
  pages,
  projects,
  pagesOf,
  read,
  tell,
  tellAfterMs,
}: {
  pages: Pick<PageStore, 'onChange'>;
  projects: Pick<ProjectStore, 'list'>;
  /** Every project that keeps such a page, trashed or not. */
  pagesOf: () => { projectId: string; pageId: string }[];
  read: (projectId: string) => T;
  tell: (data: T) => void;
  /** How long after the last change clients hear of it. */
  tellAfterMs: number;
}): ProjectPageWatch<T> {
  /**
   * What clients last heard per project, so a tree change elsewhere (any
   * page made or moved) tells nobody. One entry per project with a page.
   */
  const told = new Map<string, string>();
  /** Pages edited since the last sweep; cleared by every sweep. */
  const edited = new Set<string>();
  let treeChanged = false;
  let sweep: NodeJS.Timeout | undefined;

  const tellOne = (projectId: string, live: ReadonlySet<string>) => {
    // Deleted meanwhile: its project_context row went with it.
    if (!live.has(projectId)) {
      told.delete(projectId);
      return;
    }
    const data = read(projectId);
    const key = JSON.stringify(data);
    if (told.get(projectId) === key) return;
    told.set(projectId, key);
    tell(data);
  };

  const tellChanged = () => {
    sweep = undefined;
    const projectIds = new Set<string>();
    for (const { projectId, pageId } of pagesOf())
      if (treeChanged || edited.has(pageId)) projectIds.add(projectId);
    if (treeChanged)
      for (const projectId of told.keys()) projectIds.add(projectId);
    edited.clear();
    treeChanged = false;
    if (projectIds.size === 0) return;
    const live = new Set(projects.list().map((project) => project.id));
    for (const projectId of projectIds) tellOne(projectId, live);
  };

  // The listener only notes what changed, so a bulk change costs no queries.
  const stopListening = pages.onChange((change) => {
    if (change.kind === 'update') edited.add(change.id);
    // Made, renamed, trashed or restored: the tree doesn't say which page.
    else if (change.kind === 'tree') treeChanged = true;
    else return;
    clearTimeout(sweep);
    sweep = setTimeout(tellChanged, tellAfterMs);
    sweep.unref();
  });

  return {
    heard(projectId, data) {
      told.set(projectId, JSON.stringify(data));
    },
    stop() {
      stopListening();
      clearTimeout(sweep);
      edited.clear();
      told.clear();
    },
  };
}
