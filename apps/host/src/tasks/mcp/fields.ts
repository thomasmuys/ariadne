import {
  MAX_FIELD_TEXT,
  MAX_PROJECT_FIELDS,
  type CustomField,
  type CustomFieldValue,
  type Project,
  type Task,
} from '@ariadne/contracts';
import { z } from 'zod';
import { projectName } from '../../mcp-projects.ts';
import { foldName } from '../store/labels.ts';
import { TaskError, type TaskStore } from '../store.ts';
import { text, type ToolResult } from './text.ts';

/** Custom field values as an agent gives them: by field name. */
export const FieldValuesArg = z
  .record(
    z.string().min(1).max(40),
    z.union([z.string().max(MAX_FIELD_TEXT), z.number(), z.null()]),
  )
  .refine((values) => Object.keys(values).length <= MAX_PROJECT_FIELDS, {
    error: `Set at most ${MAX_PROJECT_FIELDS} fields at once.`,
  })
  .optional()
  .describe(
    'Custom fields of the task\'s project, by name, such as {"Engine": "Godot", "Points": 3}. A choice field takes the name of one of its choices; null clears a field. list_task_fields shows the fields.',
  );

/**
 * The values an agent named, by field id, for `task`'s project. Choices are
 * named, and a number may come as text; anything else the store checks.
 */
export function fieldValuesByName(
  tasks: TaskStore,
  task: Task,
  byName: Readonly<Record<string, string | number | null>>,
): Record<string, CustomFieldValue | null> {
  const fields =
    task.projectId === null ? [] : tasks.fields.list(task.projectId);
  const values: Record<string, CustomFieldValue | null> = {};
  for (const [name, value] of Object.entries(byName)) {
    const field = fields.find((f) => foldName(f.name) === foldName(name));
    if (!field) {
      throw new TaskError(
        fields.length === 0
          ? `${task.key} has no custom fields; its project has none.`
          : `${task.key}'s project has no field called “${name}”. Its fields: ${fields.map((f) => f.name).join(', ')}.`,
      );
    }
    values[field.id] = value === null ? null : fieldValue(field, value);
  }
  return values;
}

function fieldValue(
  field: CustomField,
  value: string | number,
): CustomFieldValue {
  if (field.type === 'text') return String(value);
  if (field.type === 'number' && typeof value === 'string' && value.trim()) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  if (field.type !== 'choice' || value === '') return value;
  const choice = field.choices.find(
    (c) => foldName(c.name) === foldName(String(value)),
  );
  if (!choice) {
    throw new TaskError(
      `${field.name} has no choice “${value}”. Its choices: ${field.choices.map((c) => c.name).join(', ') || 'none yet'}.`,
    );
  }
  return choice.id;
}

/** One field as a line: its name, type and choices. */
function fieldLine(field: CustomField): string {
  const choices =
    field.type === 'choice'
      ? `: ${field.choices.map((c) => c.name).join(', ') || 'no choices yet'}`
      : '';
  return `- ${field.name} (${field.type}${choices})`;
}

/**
 * The `list_task_fields` tool: the custom fields of `project`, or of every
 * project when it is undefined. `projectOf` finds a project by id.
 */
export function listFields(
  tasks: TaskStore,
  project: Project | undefined,
  projectOf: (id: string) => Project | undefined,
): ToolResult {
  const fields = tasks.fields.list(project?.id);
  if (project) {
    return text(
      fields.length === 0
        ? `${projectName(project)} has no custom fields.`
        : `Custom fields of ${projectName(project)}:\n${fields.map(fieldLine).join('\n')}`,
    );
  }
  const ids = [...new Set(fields.map((field) => field.projectId))];
  const sections = ids.map((id) => {
    const owner = projectOf(id);
    const own = fields.filter((field) => field.projectId === id);
    return `${owner ? projectName(owner) : id}:\n${own.map(fieldLine).join('\n')}`;
  });
  return text(
    sections.length === 0
      ? 'No project has custom fields.'
      : `Custom fields by project:\n\n${sections.join('\n\n')}`,
  );
}
