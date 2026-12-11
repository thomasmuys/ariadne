import type { HostClient } from '../host-client.ts';

/**
 * Takes what the host says is due (task reminders, meeting notifications)
 * and shows it: when main connects, so one missed while the app was closed
 * shows then, and each time the host sends `dueEvent`. One take at a time;
 * a take asked for meanwhile runs once after it.
 */
export function takeWhenDue<T>({
  client,
  dueEvent,
  take,
  show,
  name,
}: {
  client: Pick<HostClient, 'onEvent' | 'onState'>;
  /** The host event that says something is due. */
  dueEvent: string;
  /** Asks the host for what is due, which it hands out once. */
  take: () => Promise<readonly T[]>;
  show: (item: T) => void;
  /** What it takes, for the log. */
  name: string;
}): void {
  let taking: Promise<void> | undefined;
  let again = false;
  const run = (): void => {
    if (taking) {
      again = true;
      return;
    }
    taking = take()
      .then(
        (items) => {
          for (const item of items) show(item);
        },
        (error: unknown) => console.warn(`[${name}] take failed`, error),
      )
      .finally(() => {
        taking = undefined;
        if (again) {
          again = false;
          run();
        }
      });
  };
  client.onState((state) => {
    if (state.status === 'connected') run();
  });
  client.onEvent((event) => {
    if (event.event === dueEvent) run();
  });
}
