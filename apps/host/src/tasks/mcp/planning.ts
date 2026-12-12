import {
  CustomFieldMethods,
  TaskMethods,
  type CustomField,
  type TaskLabel,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { z } from 'zod';
import { ProjectRef } from '../../mcp-projects.ts';
import { actorOf } from '../../origins.ts';
import type { TaskTools } from '../mcp.ts';
import { foldName } from '../store/labels.ts';
import { failure, text, type ToolResult } from './text.ts';

export interface PlanningTools extends Pick<
  TaskTools,
  'tasks' | 'scope' | 'origin'
> {
  guard: <A>(run: (args: A) => ToolResult) => (args: A) => ToolResult;
}

const labelLine = ({ name, color, id }: TaskLabel) =>
  `${name} (${color}, id: ${id})`;

const NewLabel = TaskMethods['taskLabels.create'].params;
const EditLabel = TaskMethods['taskLabels.update'].params;

export function registerLabels(
  server: McpServer,
  { tasks, origin, guard }: PlanningTools,
): void {
  server.registerTool(
    'list_labels',
    {
      description:
        'List task labels across the workspace, with their colours and ids. Set labels on a task by name with update_task.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    guard(() =>
      text(tasks.labels().map(labelLine).join('\n') || 'No task labels yet.'),
    ),
  );

  server.registerTool(
    'create_label',
    {
      description:
        'Make a task label, or return the existing label of that name unchanged.',
      inputSchema: NewLabel.shape,
    },
    guard(({ name, color }: z.infer<typeof NewLabel>) =>
      text(labelLine(tasks.createLabel(name, color, origin))),
    ),
  );

  server.registerTool(
    'update_label',
    {
      description:
        'Rename or recolour a task label everywhere. Use its id from list_labels.',
      inputSchema: EditLabel.shape,
    },
    guard(({ id, ...change }: z.infer<typeof EditLabel>) => {
      if (!change.name && !change.color)
        return failure('Give a name or color.');
      return text(labelLine(tasks.updateLabel(id, change, origin)));
    }),
  );

  if (actorOf(origin).kind !== 'agent') return;
  server.registerTool(
    'delete_label',
    {
      description:
        'Permanently delete a label by id and take it off every task.',
      inputSchema: TaskMethods['taskLabels.delete'].params.shape,
      annotations: { destructiveHint: true },
    },
    guard(({ id }: { id: string }) =>
      text(`Deleted label ${tasks.deleteLabel(id, origin)}.`),
    ),
  );
}

const NewField = CustomFieldMethods['customFields.create'].params
  .omit({ projectId: true })
  .extend({ project: ProjectRef });
const EditField = CustomFieldMethods['customFields.update'].params;

function describeField(field: CustomField): string {
  const options = field.choices.map((c) => `${c.name} (id: ${c.id})`);
  return `${field.name} (${field.type}, id: ${field.id})${options.length ? ': ' + options.join(', ') : ''}`;
}

export function registerFields(
  server: McpServer,
  { tasks, origin, scope, guard }: PlanningTools,
): void {
  server.registerTool(
    'create_task_field',
    {
      description:
        'Add a custom field to a project. For a choice field give the option names in choices. Set values with update_task.',
      inputSchema: NewField.shape,
    },
    guard(({ project, ...field }: z.infer<typeof NewField>) => {
      const owner = scope(project);
      if (!owner) return failure('Give a project for this field.');
      return text(
        describeField(
          tasks.fields.create({ ...field, projectId: owner.id }, origin),
        ),
      );
    }),
  );

  server.registerTool(
    'update_task_field',
    {
      description:
        'Rename a custom field or replace its choices. Get ids with list_task_fields (include_ids: true). Send every choice to keep, with its id when renaming it. Omitted choices are removed from tasks.',
      inputSchema: EditField.shape,
      annotations: { destructiveHint: true },
    },
    guard(({ id, name, choices }: z.infer<typeof EditField>) => {
      if (!name && !choices) return failure('Give a name or choices.');
      const before = tasks.fields.list().find((f) => f.id === id);
      if (!before) return failure('Custom field not found.');
      const next = choices?.map((c) => ({
        name: c.name,
        id:
          c.id ??
          before.choices.find((old) => foldName(old.name) === foldName(c.name))
            ?.id,
      }));
      if (next) {
        const kept = next.flatMap((c) => c.id ?? []);
        if (new Set(kept).size !== kept.length)
          return failure('Give each choice id only once.');
      }
      return text(
        describeField(tasks.fields.update(id, { name, choices: next }, origin)),
      );
    }),
  );

  if (actorOf(origin).kind !== 'agent') return;
  server.registerTool(
    'delete_task_field',
    {
      description:
        'Permanently delete a custom field and all its task values. Get its id with list_task_fields (include_ids: true).',
      inputSchema: CustomFieldMethods['customFields.delete'].params.shape,
      annotations: { destructiveHint: true },
    },
    guard(({ id }: { id: string }) =>
      text(`Deleted task field ${tasks.fields.delete(id, origin)}.`),
    ),
  );
}
