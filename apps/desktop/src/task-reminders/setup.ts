import type { HostClient } from '../host-client.ts';
import type { Notifier } from '../run-notices/setup.ts';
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
  // One take at a time; a call asked for meanwhile runs once after it.
  let taking: Promise<void> | undefined;
  let again = false;
  const take = (): void => {
    if (taking) {
      again = true;
      return;
    }
    taking = client
      .call('tasks.takeReminders', undefined)
      .then(
        (tasks) => {
          for (const task of tasks) {
            notifier.notify(`reminder:${task.id}`, reminderNotice(task), {
              channel: OPEN_TASK_CHANNEL,
              id: task.id,
            });
          }
        },
        (error: unknown) =>
          console.warn('[reminders] tasks.takeReminders failed', error),
      )
      .finally(() => {
        taking = undefined;
        if (again) {
          again = false;
          take();
        }
      });
  };
  client.onState((state) => {
    if (state.status === 'connected') take();
  });
  client.onEvent((event) => {
    if (event.event === 'tasks.remindersDue') take();
  });
}
