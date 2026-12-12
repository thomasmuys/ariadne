import type {
  CustomField,
  Property,
  RowProperties,
  Task,
} from '@ariadne/contracts';

/*
 * The fake host's custom fields for the task views' tests
 * (tasks-test-setup.ts): the fields themselves, and a task read as a row
 * of its project's tasks (#1162).
 */

/** The fake host's answer to a `customFields.*` call, and the fields after. */
export function customFieldCall(
  fields: CustomField[],
  method: string,
  params: unknown,
): { fields: CustomField[]; result: unknown } {
  const p = params as {
    id: string;
    projectId: string;
    name?: string;
    type: CustomField['type'];
    choices?: (string | { id?: string; name: string })[];
  };
  const id = (n: number, tag: string) =>
    `00000000-0000-4000-${tag}-${String(n).padStart(12, '0')}`;
  let made = fields.flatMap((f) => f.choices).length;
  const choices = (list: typeof p.choices = []) =>
    list.map((c) =>
      typeof c === 'string'
        ? { id: id(++made, 'd000'), name: c }
        : { id: c.id ?? id(++made, 'd000'), name: c.name },
    );
  switch (method) {
    case 'customFields.create': {
      const field: CustomField = {
        id: id(fields.length + 1, 'b000'),
        projectId: p.projectId,
        name: p.name ?? '',
        type: p.type,
        choices: choices(p.choices),
      };
      return { fields: [...fields, field], result: field };
    }
    case 'customFields.update': {
      const next = fields.map((f) =>
        f.id === p.id
          ? {
              ...f,
              name: p.name ?? f.name,
              choices: p.choices ? choices(p.choices) : f.choices,
            }
          : f,
      );
      return { fields: next, result: next.find((f) => f.id === p.id) };
    }
    case 'customFields.delete':
      return {
        fields: fields.filter((f) => f.id !== p.id),
        result: { deleted: p.id },
      };
    default:
      return { fields, result: fields };
  }
}

/**
 * Task `task` as a row of its project's tasks (#1162), its project's
 * custom fields as the properties they are stored as; null in no project.
 */
export function taskRow(
  task: Task,
  fields: readonly CustomField[],
): RowProperties | null {
  const projectId = task.projectId;
  if (!projectId) return null;
  return {
    databaseId: projectId,
    properties: fieldProperties(fields).filter(
      (p) => p.databaseId === projectId,
    ),
    values: task.fieldValues,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    createdBy: 'user',
    editedBy: 'user',
  };
}

/** Custom fields as the task properties `tasks.properties` answers with. */
export function fieldProperties(fields: readonly CustomField[]): Property[] {
  return fields.map((f) => ({
    id: f.id,
    databaseId: f.projectId,
    name: f.name,
    type: f.type === 'choice' ? 'select' : f.type,
    options: f.type === 'choice' ? { choices: f.choices } : {},
  }));
}
