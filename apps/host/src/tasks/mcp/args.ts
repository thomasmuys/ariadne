import {
  MAX_BLOCKERS,
  MAX_TASK_LABELS,
  TaskDueDate,
  TaskLabelName,
  TaskRepeat,
  TaskTitle,
} from '@ariadne/contracts';
import { z } from 'zod';

// Arguments several task tools share.

/** How an agent names a task: its key (`T-12`) or its id. */
export const TaskRef = z
  .string()
  .min(1)
  .max(64)
  .describe('The task key, such as T-12, or its id');

export const DueDateArg = TaskDueDate.nullable()
  .optional()
  .describe('Due day as YYYY-MM-DD, or null to clear it');
export const LabelsArg = z
  .array(TaskLabelName)
  .max(MAX_TASK_LABELS)
  .optional()
  .describe(
    'Label names; replaces all its labels. Labels that do not exist yet are created. [] removes them all.',
  );

/** How a task repeats once done. */
export const RepeatArg = TaskRepeat.describe(
  'How it repeats once done: rule daily, weekdays (Monday to Friday), weekly (with days, such as ["mon", "thu"]), monthly (same day of the month) or everyDays (with days, a number from 1 to 365); from due (count from its due date) or done (from the day it is done). Moving it to done leaves a copy in to do, due on the next day of the repeat, which takes the repeat over.',
);

/** Tasks on the other side of blocking links; replaces them all. */
export const BlockRefsArg = z.array(TaskRef).max(MAX_BLOCKERS).optional();

/** A title on one line, as tasks show it. */
export const Title = TaskTitle.transform((title) =>
  title.replace(/\s+/g, ' ').trim(),
).pipe(z.string().min(1, 'Give the task a title.'));
