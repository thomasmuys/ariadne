import type { TaskPriority, TaskStatus } from '@ariadne/contracts';
import type { IconName } from '../icons.ts';

/** Each status's icon (#925); kept apart from the DOM for code that runs in Node. */
export const STATUS_ICONS: Record<TaskStatus, IconName> = {
  todo: 'statusTodo',
  doing: 'statusDoing',
  done: 'statusDone',
};

/** Each priority's bars. */
export const PRIORITY_ICONS: Record<TaskPriority, IconName> = {
  none: 'priorityNone',
  low: 'priorityLow',
  medium: 'priorityMedium',
  high: 'priorityHigh',
  urgent: 'priorityUrgent',
};
