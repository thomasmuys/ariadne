import {
  MAX_BLOCKERS,
  MAX_TASK_LABELS,
  TaskDueDate,
  TaskLabelName,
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

/** Tasks on the other side of blocking links; replaces them all. */
export const BlockRefsArg = z.array(TaskRef).max(MAX_BLOCKERS).optional();

/** A title on one line, as tasks show it. */
export const Title = TaskTitle.transform((title) =>
  title.replace(/\s+/g, ' ').trim(),
).pipe(z.string().min(1, 'Give the task a title.'));
