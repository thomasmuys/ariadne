import {
  currentSprint,
  SprintId,
  SprintName,
  type Sprint,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actorOf } from '../../origins.ts';
import { TaskRef } from './args.ts';
import type { PlanningTools } from './planning.ts';
import { failure, text } from './text.ts';

const Members = z
  .array(TaskRef)
  .max(50)
  .optional()
  .describe(
    'Tasks to add by key or id. Open subtasks follow their parent. Epics cannot join a sprint.',
  );
const Create = {
  name: SprintName,
  start_date: z.iso.date(),
  end_date: z.iso.date(),
  tasks: Members,
};
const Edit = {
  id: SprintId,
  name: SprintName.optional(),
  start_date: Create.start_date.optional(),
  end_date: Create.end_date.optional(),
  tasks: Members,
  remove_tasks: z
    .array(TaskRef)
    .max(50)
    .optional()
    .describe('Tasks to move from this sprint to the backlog'),
};
type NewSprint = z.infer<z.ZodObject<typeof Create>>;
type EditSprint = z.infer<z.ZodObject<typeof Edit>>;

function sprintLine(sprint: Sprint): string {
  return `${sprint.name} (${sprint.startDate} to ${sprint.endDate}, ${sprint.closedAt ? 'closed' : 'open'}, id: ${sprint.id})`;
}

function plan({ tasks, origin }: PlanningTools, input: NewSprint | EditSprint) {
  const add = (input.tasks ?? []).map((ref) => tasks.find(ref));
  const remove = (
    'remove_tasks' in input ? (input.remove_tasks ?? []) : []
  ).map((ref) => tasks.find(ref));
  if (
    'id' in input &&
    !input.name &&
    !input.start_date &&
    !input.end_date &&
    !add.length &&
    !remove.length
  )
    return failure('Give a new name, dates or tasks to add or remove.');
  if (add.some((task) => remove.some((other) => other.id === task.id)))
    return failure('A task cannot be both added and removed.');
  if ('id' in input && remove.some((task) => task.sprintId !== input.id))
    return failure('Only remove tasks in this sprint.');

  return tasks.planSprint(() => {
    const sprint =
      'id' in input
        ? tasks.sprints.update(
            input.id,
            {
              name: input.name,
              startDate: input.start_date,
              endDate: input.end_date,
            },
            origin,
          )
        : tasks.sprints.create(
            {
              name: input.name,
              startDate: input.start_date,
              endDate: input.end_date,
            },
            origin,
          );
    for (const task of remove)
      tasks.setFields(task.id, { sprintId: null }, origin);
    for (const task of add)
      tasks.setFields(task.id, { sprintId: sprint.id }, origin);
    const members = tasks
      .list()
      .filter((t) => t.sprintId === sprint.id)
      .map((t) => t.key);
    return text(
      `${sprintLine(sprint)}\nTasks: ${members.join(', ') || 'none'}`,
    );
  });
}

export function registerSprints(server: McpServer, tools: PlanningTools): void {
  const { tasks, origin, guard } = tools;
  server.registerTool(
    'list_sprints',
    {
      description:
        'List all sprints with dates, ids and task keys, marking the current sprint.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    guard(() => {
      const sprints = tasks.sprints.list();
      const current = currentSprint(sprints);
      const members = new Map<string, string[]>();
      for (const task of tasks.list()) {
        if (!task.sprintId) continue;
        const keys = members.get(task.sprintId) ?? [];
        keys.push(task.key);
        members.set(task.sprintId, keys);
      }
      return text(
        sprints
          .map(
            (s) =>
              `${s === current ? 'Current: ' : ''}${sprintLine(s)}\nTasks: ${members.get(s.id)?.join(', ') || 'none'}`,
          )
          .join('\n') || 'No sprints yet.',
      );
    }),
  );
  server.registerTool(
    'create_sprint',
    {
      description:
        'Start a sprint, optionally with tasks. Give its first and last day as YYYY-MM-DD.',
      inputSchema: Create,
    },
    guard((input: NewSprint) => plan(tools, input)),
  );
  server.registerTool(
    'update_sprint',
    {
      description:
        'Rename or reschedule an open sprint by id, add tasks or move tasks back to the backlog. Other tasks stay in the sprint.',
      inputSchema: Edit,
    },
    guard((input: EditSprint) => plan(tools, input)),
  );
  server.registerTool(
    'close_sprint',
    {
      description:
        'Close a sprint by id. Finished tasks stay. Give another open sprint id in carry_to for unfinished tasks or omit it for the backlog.',
      inputSchema: { id: SprintId, carry_to: SprintId.nullish() },
      annotations: { destructiveHint: true },
    },
    guard(
      ({
        id,
        carry_to,
      }: {
        id: string;
        carry_to?: string | null | undefined;
      }) => {
        const { sprint, carried } = tasks.sprints.close(
          id,
          carry_to ?? null,
          origin,
        );
        return text(
          `${sprintLine(sprint)}\nMoved ${carried} unfinished ${carried === 1 ? 'task' : 'tasks'} to ${carry_to ?? 'the backlog'}.`,
        );
      },
    ),
  );
  if (actorOf(origin).kind === 'agent')
    server.registerTool(
      'delete_sprint',
      {
        description:
          'Permanently delete a sprint by id, returning all its tasks to the backlog.',
        inputSchema: { id: SprintId },
        annotations: { destructiveHint: true },
      },
      guard(({ id }: { id: string }) =>
        text(`Deleted sprint ${tasks.sprints.delete(id, origin)}.`),
      ),
    );
}
