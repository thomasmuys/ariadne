import {
  hasChoices,
  MAX_PROJECT_FIELDS,
  MAX_PROPERTY_TEXT,
  PROPERTY_TYPE_NAMES,
  type Project,
  type Property,
  type PropertyValue,
  type Task,
} from '@ariadne/contracts';
import { z } from 'zod';
import { projectName } from '../../mcp-projects.ts';
import { TaskError, type TaskStore } from '../store.ts';
import { text, type ToolResult } from './text.ts';

/** Task property values as an agent gives them: by property name. */
export const FieldValuesArg = z
  .record(
    z.string().min(1).max(100),
    z.union([
      z.string().max(MAX_PROPERTY_TEXT),
      z.number(),
      z.boolean(),
      z.array(z.string().max(MAX_PROPERTY_TEXT)).max(100),
      z.null(),
    ]),
  )
  .refine((values) => Object.keys(values).length <= MAX_PROJECT_FIELDS, {
    error: `Set at most ${MAX_PROJECT_FIELDS} properties at once.`,
  })
  .optional()
  .describe(
    'Properties of the task\'s project, by name, such as {"Engine": "Godot", "Points": 3, "Reviewed": true, "Tags": ["UI", "Bug"], "Start": "2026-12-31"}. An option takes its name, a relation the titles or keys (T-12) of what it links, a person a name, a date 2026-12-31 or 2026-12-31 → 2027-01-04; null clears one. list_task_fields shows the properties.',
  );

/**
 * The values an agent named, by property id, for `task`'s project, read as
 * a database row's are; the store checks what they link.
 */
export function fieldValuesByName(
  tasks: TaskStore,
  task: Task,
  byName: NonNullable<z.infer<typeof FieldValuesArg>>,
): Record<string, PropertyValue | null> {
  if (task.projectId === null) {
    throw new TaskError(
      `${task.key} has no properties; it is in no project. Give it a project first.`,
    );
  }
  return tasks.fields.inputValues(task.projectId, byName);
}

/** One property as a line: its name, type and options. */
function fieldLine(property: Property, ids: boolean): string {
  const type = PROPERTY_TYPE_NAMES[property.type];
  const options = hasChoices(property.type)
    ? `: ${property.options.choices?.map((c) => (ids ? `${c.name} (id: ${c.id})` : c.name)).join(', ') || 'no options yet'}`
    : '';
  return `- ${property.name} (${type}${options})${ids ? ` (id: ${property.id})` : ''}`;
}

/**
 * The `list_task_fields` tool: the task properties of `project`, or of
 * every project when it is undefined. `projectOf` finds a project by id.
 */
export function listFields(
  tasks: TaskStore,
  project: Project | undefined,
  projectOf: (id: string) => Project | undefined,
  ids = false,
): ToolResult {
  const fields = tasks.fields.properties(project?.id);
  if (project) {
    return text(
      fields.length === 0
        ? `${projectName(project)}'s tasks have no properties.`
        : `Task properties of ${projectName(project)}:\n${fields.map((p) => fieldLine(p, ids)).join('\n')}`,
    );
  }
  const projectIds = [...new Set(fields.map((field) => field.databaseId))];
  const sections = projectIds.map((id) => {
    const owner = projectOf(id);
    const own = fields.filter((field) => field.databaseId === id);
    return `${owner ? projectName(owner) : id}:\n${own.map((p) => fieldLine(p, ids)).join('\n')}`;
  });
  return text(
    sections.length === 0
      ? "No project's tasks have properties."
      : `Task properties by project:\n\n${sections.join('\n\n')}`,
  );
}
