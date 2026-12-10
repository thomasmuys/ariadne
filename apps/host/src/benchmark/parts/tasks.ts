import {
  addDays,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type CustomField,
  type CustomFieldValue,
} from '@ariadne/contracts';
import type { TaskStore } from '../../tasks/store.ts';
import type { WorkspaceSizes } from '../sizes.ts';
import { wordAt } from './words.ts';

interface TasksInput {
  tasks: TaskStore;
  sizes: WorkspaceSizes;
  projectIds: readonly string[];
  /** Today, `2026-12-10`: sprints and due dates fall around it. */
  today: string;
}

const SPRINT_DAYS = 14;
/** Sprints from this one on are still running or to come. */
const OPEN_SPRINTS = 10;

function makeSprints({ tasks, sizes, today }: TasksInput): string[] {
  const first = addDays(today, -SPRINT_DAYS * (sizes.sprints - OPEN_SPRINTS));
  return Array.from({ length: sizes.sprints }, (_, at) => {
    const startDate = addDays(first, at * SPRINT_DAYS);
    return tasks.sprints.create({
      name: `Sprint ${at + 1}`,
      startDate,
      endDate: addDays(startDate, SPRINT_DAYS - 1),
    }).id;
  }).slice(-OPEN_SPRINTS);
}

function makeFields(tasks: TaskStore, projectId: string): CustomField[] {
  return [
    tasks.fields.create({ projectId, name: 'Owner', type: 'text' }),
    tasks.fields.create({ projectId, name: 'Estimate', type: 'number' }),
    tasks.fields.create({
      projectId,
      name: 'Platform',
      type: 'choice',
      choices: ['Windows', 'macOS', 'Linux', 'Web'],
    }),
  ];
}

function fieldValues(
  fields: readonly CustomField[],
  at: number,
): Record<string, CustomFieldValue> {
  const values: Record<string, CustomFieldValue> = {};
  const [owner, estimate, platform] = fields;
  if (owner) values[owner.id] = `Person ${at % 9}`;
  if (estimate) values[estimate.id] = (at % 13) + 1;
  const choice = platform?.choices[at % platform.choices.length];
  if (platform && choice) values[platform.id] = choice.id;
  return values;
}

/** The epic and task most recently made in a project, as parents to come. */
interface Parents {
  epic?: string;
  task?: string;
}

/** Where task `at` of a project goes: an epic, a task or a subtask. */
function placement(
  at: number,
  parents: Parents,
  projectId: string,
): { kind?: 'epic'; parentId?: string; projectId?: string } {
  if (at % 20 === 0) return { kind: 'epic', projectId };
  // Three in ten are subtasks of a task made just before.
  if (at % 10 < 3 && parents.task) return { parentId: parents.task };
  if (at % 2 === 0 && parents.epic) return { parentId: parents.epic };
  return { projectId };
}

interface ProjectTasks {
  input: TasksInput;
  projectId: string;
  count: number;
  labels: readonly string[];
  sprints: readonly string[];
}

function seedProject({
  input,
  projectId,
  count,
  labels,
  sprints,
}: ProjectTasks): void {
  const { tasks, today } = input;
  const fields = makeFields(tasks, projectId);
  const parents: Parents = {};
  for (let at = 0; at < count; at++) {
    const label = labels[at % labels.length];
    const place = placement(at, parents, projectId);
    const task = tasks.add(`${wordAt(at)}: fix the ${wordAt(at + 5)} step`, {
      status: TASK_STATUSES[at % TASK_STATUSES.length],
      priority: TASK_PRIORITIES[at % TASK_PRIORITIES.length],
      dueDate: at % 5 === 0 ? addDays(today, (at % 40) - 20) : undefined,
      labels: at % 3 === 0 && label ? [label] : undefined,
      ...place,
    });
    const sprintId = sprints[at % sprints.length];
    // Sprints take tasks straight in a project; subtasks follow their parent.
    const inSprint = at % 4 === 3 && !place.parentId;
    if (task.kind === 'epic') parents.epic = task.id;
    // A task straight in the project or an epic can hold subtasks.
    else if (!place.parentId || place.parentId === parents.epic) {
      parents.task = task.id;
    }
    if (inSprint || at % 3 === 1) {
      tasks.setFields(task.id, {
        ...(inSprint && sprintId ? { sprintId } : {}),
        ...(at % 3 === 1 ? { fieldValues: fieldValues(fields, at) } : {}),
      });
    }
  }
}

/** Tasks across the projects, with epics, subtasks, labels, fields and sprints. */
export function seedTasks(input: TasksInput): void {
  const { tasks, sizes, projectIds } = input;
  const labels = Array.from(
    { length: sizes.labels },
    (_, at) => tasks.createLabel(`${wordAt(at)} label`).name,
  );
  const sprints = makeSprints(input);
  projectIds.forEach((projectId, at) => {
    const share = Math.floor(sizes.tasks / projectIds.length);
    const count =
      at === 0 ? sizes.tasks - share * (projectIds.length - 1) : share;
    seedProject({ input, projectId, count, labels, sprints });
  });
}
