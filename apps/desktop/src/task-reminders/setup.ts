import type { HostClient } from '../host-client.ts';
import type { Notifier } from '../notices/shown.ts';
import { takeWhenDue } from '../notices/take-due.ts';
import { OPEN_TASK_CHANNEL } from './channels.ts';
import { reminderNotice } from './notice.ts';

export interface TaskRemindersSetup {
  client: Pick<HostClient, 'call' | 'onEvent' | 'onState'>;
  notifier: Notifier;
}

/**
 * Task reminders as desktop notifications, under the same setting as agent
 * runs. Main takes due reminders from the host when it connects (one missed
 * while the app was closed fires then) and each time the host says one is
 * due. A click brings a window forward on the task.
 */
export function setUpTaskReminders({
  client,
  notifier,
}: TaskRemindersSetup): void {
  takeWhenDue({
    client,
    name: 'reminders',
    dueEvent: 'tasks.remindersDue',
    take: () => client.call('tasks.takeReminders', undefined),
    show: (task) =>
      notifier.notify(`reminder:${task.id}`, reminderNotice(task), {
        channel: OPEN_TASK_CHANNEL,
        id: task.id,
      }),
  });
}
