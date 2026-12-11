import { moveAmongActive, type Project } from '@ariadne/contracts';
import { railSections } from './tile-look.ts';

/** What the right-click menu on a project's tile can do. */
export type TileAction = 'pin' | 'unpin' | 'up' | 'down' | 'archive' | 'edit';

export interface TileChoice {
  action: TileAction;
  label: string;
}

/** The section of the rail `project` is in, in rail order. */
function sectionOf(projects: readonly Project[], project: Project): Project[] {
  const { pinned, others } = railSections(projects);
  return project.pinned ? pinned : others;
}

/**
 * The right-click menu of `project`'s tile: pin or unpin it, move it up or
 * down within its section where there is room, archive it and edit it.
 */
export function tileChoices(
  projects: readonly Project[],
  project: Project,
): TileChoice[] {
  const section = sectionOf(projects, project);
  const at = section.findIndex((each) => each.id === project.id);
  return [
    project.pinned
      ? { action: 'unpin', label: 'Unpin' }
      : { action: 'pin', label: 'Pin to top' },
    ...(at > 0 ? [{ action: 'up', label: 'Move up' } as const] : []),
    ...(at >= 0 && at < section.length - 1
      ? [{ action: 'down', label: 'Move down' } as const]
      : []),
    { action: 'archive', label: 'Archive project' },
    { action: 'edit', label: 'Edit project…' },
  ];
}

/**
 * Where project `id` goes among `projects`, the ones in use (the index
 * `projects.move` takes), when dropped before or `after` project `target`.
 * Undefined when either is unknown or they are the same.
 */
export function dropIndex(
  projects: readonly Project[],
  id: string,
  target: string,
  after: boolean,
): number | undefined {
  if (id === target) return undefined;
  const rest = [...projects]
    .sort((a, b) => a.position - b.position)
    .filter((project) => project.id !== id);
  if (rest.length === projects.length) return undefined;
  const at = rest.findIndex((project) => project.id === target);
  if (at < 0) return undefined;
  return after ? at + 1 : at;
}

/**
 * The index for moving `project` one place up or down within its section
 * of the rail, or undefined at that end of it.
 */
export function stepIndex(
  projects: readonly Project[],
  project: Project,
  step: -1 | 1,
): number | undefined {
  const section = sectionOf(projects, project);
  const at = section.findIndex((each) => each.id === project.id);
  const neighbour = at < 0 ? undefined : section[at + step];
  return neighbour && dropIndex(projects, project.id, neighbour.id, step > 0);
}

/**
 * `projects` (archived ones too) as they will be once `id` moved to `index`
 * among those in use, with positions renumbered: what the rail shows while
 * the host saves the move.
 */
export function movedProjects(
  projects: readonly Project[],
  id: string,
  index: number,
): Project[] {
  const sorted = [...projects].sort((a, b) => a.position - b.position);
  const moved = moveAmongActive(sorted, id, index) ?? sorted;
  return moved.map((project, position) => ({ ...project, position }));
}
