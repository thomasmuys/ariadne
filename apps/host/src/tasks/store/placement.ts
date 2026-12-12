import {
  descendantsOf,
  placementProblem,
  type TaskKind,
} from '@ariadne/contracts';
import { inArray } from 'drizzle-orm';
import { tasks } from '../../db/schema.ts';
import { dropOtherProjectValues, type LinkSink } from './field-values.ts';
import { nodes, requireProject, requireTask } from './queries.ts';
import { now, TaskError, type TaskRow, type Tx } from './rows.ts';

/** What a change asks of a task's place: its kind, parent and project. */
export interface PlacementFields {
  /** Making a task an epic takes it out of its parent, unless one is given. */
  kind?: TaskKind | undefined;
  /** The epic or task to sit inside; null takes it out. */
  parentId?: string | null | undefined;
  /** The project; null takes it out of any. */
  projectId?: string | null | undefined;
}

/** Refuses a kind and parent that would break the epic, task, subtask chain. */
export function checkPlacement(
  tx: Tx,
  id: string,
  next: { kind: TaskKind; parentId: string | null },
): void {
  const problem = placementProblem(nodes(tx), id, next);
  if (problem) throw new TaskError(problem);
}

/**
 * The kind, parent and project `fields` give task `before`, checked. Tasks
 * inside it follow it to a new project, and every one of them loses its
 * values for the old project's custom fields.
 */
export function placementChange(
  tx: Tx,
  before: TaskRow,
  fields: PlacementFields,
  sink: LinkSink,
): Partial<Pick<TaskRow, 'kind' | 'parentId' | 'projectId'>> {
  const kind = fields.kind ?? before.kind;
  const next = nextParent(tx, before, fields);
  const { parentId } = next;
  const change: Partial<Pick<TaskRow, 'kind' | 'parentId' | 'projectId'>> = {};
  if (kind !== before.kind || parentId !== before.parentId) {
    checkPlacement(tx, before.id, { kind, parentId });
    if (kind !== before.kind) change.kind = kind;
    if (parentId !== before.parentId) change.parentId = parentId;
  }
  // A parent brings its own project.
  const projectId =
    parentId === null ? next.projectId : requireTask(tx, parentId).projectId;
  if (projectId !== before.projectId) {
    change.projectId = projectId;
    const inside = descendantsOf(nodes(tx), before.id).map((n) => n.id);
    if (inside.length > 0) {
      tx.update(tasks)
        .set({ projectId, updatedAt: now() })
        .where(inArray(tasks.id, inside))
        .run();
    }
    dropOtherProjectValues(tx, [before.id, ...inside], projectId, sink);
  }
  return change;
}

/** The parent and project `fields` ask for, before checking the chain. */
function nextParent(
  tx: Tx,
  before: TaskRow,
  fields: PlacementFields,
): { parentId: string | null; projectId: string | null } {
  // An epic sits at the top, so making one takes it out of its parent.
  let parentId =
    fields.parentId !== undefined
      ? fields.parentId
      : fields.kind === 'epic'
        ? null
        : before.parentId;
  let projectId = before.projectId;
  if (fields.projectId !== undefined && fields.projectId !== projectId) {
    requireProject(tx, fields.projectId);
    projectId = fields.projectId;
    // A parent in another project would split the tree: leave it.
    if (
      parentId !== null &&
      fields.parentId === undefined &&
      requireTask(tx, parentId).projectId !== projectId
    )
      parentId = null;
  }
  return { parentId, projectId };
}
