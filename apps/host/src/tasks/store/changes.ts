import type { Task } from '@ariadne/contracts';
import { getTableName, inArray } from 'drizzle-orm';
import { properties, taskPropertyValues } from '../../db/databases-schema.ts';
import type { WorkspaceDb } from '../../db/index.ts';
import {
  sprints,
  taskBlocks,
  taskLabelLinks,
  taskLabels,
  tasks,
} from '../../db/schema.ts';
import { taskComments } from '../../db/task-activity-schema.ts';
import { taskTrash } from '../../db/task-trash-schema.ts';
import { ListChanges } from '../../list-changes.ts';
import { loadTasks } from './load.ts';

/**
 * Notes which tasks each change touched: a task's row, labels, custom field
 * values and blockers are all part of the `Task` clients hold, and its
 * comments tell views showing its activity to load it again. Labels,
 * sprints and custom fields are lists of their own, so a change to them
 * sends no rows and clients load everything again.
 */
export function taskListChanges(db: WorkspaceDb): ListChanges<Task> {
  return new ListChanges<Task>(db.$client, {
    name: 'tasks',
    rows: [
      { table: getTableName(tasks), column: tasks.id.name },
      {
        table: getTableName(taskLabelLinks),
        column: taskLabelLinks.taskId.name,
      },
      {
        table: getTableName(taskPropertyValues),
        column: taskPropertyValues.taskId.name,
      },
      { table: getTableName(taskBlocks), column: taskBlocks.blockedId.name },
      // A comment changes no field, but its task's activity shows it.
      {
        table: getTableName(taskComments),
        column: taskComments.taskId.name,
      },
    ],
    marks: [
      { table: getTableName(taskLabels), mark: 'whole' },
      { table: getTableName(sprints), mark: 'whole' },
      // Task fields only until #933 adds database properties, which must
      // not reload every task: that part narrows this mark.
      { table: getTableName(properties), mark: 'whole' },
      { table: getTableName(taskTrash), mark: 'trash' },
    ],
    load: (ids) => {
      const rows = db.select().from(tasks).where(inArray(tasks.id, ids)).all();
      const found = new Set(rows.map((row) => row.id));
      return {
        changed: loadTasks(db, rows),
        removed: ids.filter((id) => !found.has(id)),
      };
    },
  });
}
