import type {
  CustomFieldValue,
  TaskKind,
  TaskPriority,
  TaskRepeat,
  TaskStatus,
} from '@ariadne/contracts';
import type { PlacementFields } from './placement.ts';

/** The fields `setFields` changes; any left out stay as they are. */
export interface TaskFields extends PlacementFields {
  priority?: TaskPriority | undefined;
  dueDate?: string | null | undefined;
  labels?: readonly string[] | undefined;
  /** The sprint, which must be open; null puts it back in the backlog. */
  sprintId?: string | null | undefined;
  /** Custom field values by field id; null clears one. */
  fieldValues?: Readonly<Record<string, CustomFieldValue | null>> | undefined;
  /** Every task that blocks it; replaces the whole set. */
  blockedBy?: readonly string[] | undefined;
  /** Every task it blocks; replaces the whole set. */
  blocks?: readonly string[] | undefined;
  /** How it repeats once done; null stops it. */
  repeat?: TaskRepeat | null | undefined;
  /** When to remind the user, an ISO time; null clears it. */
  remindAt?: string | null | undefined;
}

/** Where a new task goes in the epic, task, subtask chain. */
export interface TaskPlacement {
  kind?: TaskKind | undefined;
  parentId?: string | null | undefined;
  /** Without a parent; a task inside one takes its parent's project. */
  projectId?: string | null | undefined;
  /** The agent run whose plan it comes from, which must exist. */
  fromRun?: string | null | undefined;
}

type NewTaskFields = 'priority' | 'dueDate' | 'repeat' | 'remindAt';
/** A task for `add`: its place and fields, with labels given by name. */
export interface NewTask
  extends TaskPlacement, Pick<TaskFields, NewTaskFields> {
  status?: TaskStatus | undefined;
  /** Label names; ones that do not exist yet are made. */
  labels?: readonly string[] | undefined;
}
