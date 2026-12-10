import type { HostEvent, Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import { setUpTaskReminders } from './setup.ts';

const reminded = (key: string, title: string) =>
  ({ id: `id-${key}`, key, title }) as Task;

/** A host client whose answers the test hands out one by one. */
function fakeClient() {
  const answers: {
    resolve: (tasks: Task[]) => void;
    reject: (e: Error) => void;
  }[] = [];
  let onState: (state: HostConnectionState) => void = () => undefined;
  let onEvent: (event: HostEvent) => void = () => undefined;
  const client = {
    call: vi.fn(
      () =>
        new Promise<Task[]>((resolve, reject) =>
          answers.push({ resolve, reject }),
        ),
    ),
    onState: (listener: typeof onState) => {
      onState = listener;
      return () => undefined;
    },
    onEvent: (listener: typeof onEvent) => {
      onEvent = listener;
      return () => undefined;
    },
  };
  return {
    client,
    answers,
    connect: () => onState({ status: 'connected' } as HostConnectionState),
    due: () =>
      onEvent({ type: 'event', event: 'tasks.remindersDue', data: {} }),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('setUpTaskReminders', () => {
  it('takes due reminders on connect and on each due event, one take at a time', async () => {
    const host = fakeClient();
    const notify = vi.fn();
    setUpTaskReminders({ client: host.client as never, notifier: { notify } });
    host.connect();
    host.due();
    host.due();
    // The second and third ask wait for the first and run once after it.
    expect(host.client.call).toHaveBeenCalledTimes(1);
    host.answers[0]!.resolve([reminded('T-1', 'Call the printer')]);
    await settle();
    expect(notify).toHaveBeenCalledWith(
      'reminder:id-T-1',
      { title: 'Task reminder', body: 'T-1 Call the printer' },
      { channel: 'ariadne:open-task', id: 'id-T-1' },
    );
    expect(host.client.call).toHaveBeenCalledTimes(2);
    host.answers[1]!.resolve([]);
    await settle();
    expect(host.client.call).toHaveBeenCalledTimes(2);
  });

  it('takes again after a take that failed', async () => {
    const host = fakeClient();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const notify = vi.fn();
    setUpTaskReminders({ client: host.client as never, notifier: { notify } });
    host.due();
    host.answers[0]!.reject(new Error('Not connected to the host'));
    await settle();
    expect(warn).toHaveBeenCalled();
    host.due();
    host.answers[1]!.resolve([reminded('T-2', 'Water the plants')]);
    await settle();
    expect(notify).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
