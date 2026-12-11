import { isArchived, type Project } from '@ariadne/contracts';

/**
 * A project list, split into those in use and archived ones, each in rail
 * order (a restored one goes back to its place).
 */
export function splitArchived(list: readonly Project[]): {
  active: Project[];
  archived: Project[];
} {
  const sorted = [...list].sort((a, b) => a.position - b.position);
  return {
    active: sorted.filter((project) => !isArchived(project)),
    archived: sorted.filter(isArchived),
  };
}

/**
 * `items` (pages or tasks) without those in one of the `archived` projects:
 * what All projects, Home and the daily note list.
 */
export function outsideArchived<T extends { projectId: string | null }>(
  items: readonly T[],
  archived: readonly Pick<Project, 'id'>[],
): readonly T[] {
  if (archived.length === 0) return items;
  const ids = new Set(archived.map((project) => project.id));
  return items.filter(
    (item) => item.projectId === null || !ids.has(item.projectId),
  );
}

/** A project as `🎮 Name`, with `(archived)` after an archived one's. */
export function projectLabel(project: Project): string {
  const name = project.icon ? `${project.icon} ${project.name}` : project.name;
  return isArchived(project) ? `${name} (archived)` : name;
}

/**
 * Whether `item` is a page, or a task when `shell` knows its tasks, of one
 * of `shell`'s archived projects. A task not loaded yet counts as outside.
 */
export function inArchivedProject(
  shell: {
    archivedProjects: readonly Pick<Project, 'id'>[];
    pagesById: ReadonlyMap<string, { projectId: string | null }>;
    taskList?: readonly { id: string; projectId: string | null }[];
  },
  item: { kind: string; id: string },
): boolean {
  const projectId =
    item.kind === 'page'
      ? shell.pagesById.get(item.id)?.projectId
      : item.kind === 'task'
        ? shell.taskList?.find((task) => task.id === item.id)?.projectId
        : null;
  return (
    projectId != null &&
    shell.archivedProjects.some((project) => project.id === projectId)
  );
}

/** The window's two project lists. */
interface ProjectLists {
  projects: readonly Project[];
  archivedProjects: readonly Project[];
}

/** Every project, in use first, then archived ones. */
export const anyProjects = (lists: ProjectLists): Project[] => [
  ...lists.projects,
  ...lists.archivedProjects,
];

/** Project `id`, whether in use or archived. */
export function anyProject(
  lists: ProjectLists,
  id: string | null | undefined,
): Project | undefined {
  return anyProjects(lists).find((p) => p.id === id);
}
