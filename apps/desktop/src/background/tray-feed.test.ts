import type { AgentRun, HostEvent } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import type { UpdateState } from '../update-state.ts';
import { trayFeed } from './tray-feed.ts';
import type { TrayInputs } from './tray-status.ts';

const run = (
  id: string,
  status: AgentRun['status'],
  second: number,
  title = `Run ${id}`,
) =>
  ({
    id,
    title,
    status,
    updatedAt: `2026-12-10T10:00:${String(second).padStart(2, '0')}.000Z`,
  }) as AgentRun;

/** A stand-in host connection whose answers the test sets. */
function fakeClient() {
  const stateListeners: ((state: HostConnectionState) => void)[] = [];
  const eventListeners: ((event: HostEvent) => void)[] = [];
  const client = {
    state: { status: 'connecting' } as HostConnectionState,
    runs: [] as AgentRun[],
    reminder: null as string | null,
    calls: [] as string[],
    call: vi.fn((method: string) => {
      client.calls.push(method);
      return Promise.resolve(
        method === 'runs.list' ? client.runs : client.reminder,
      );
    }),
    onState: (listener: (state: HostConnectionState) => void) => {
      stateListeners.push(listener);
      return () => undefined;
    },
    onEvent: (listener: (event: HostEvent) => void) => {
      eventListeners.push(listener);
      return () => undefined;
    },
    setState(state: HostConnectionState) {
      client.state = state;
      for (const listener of stateListeners) listener(state);
    },
    emit(event: HostEvent) {
      for (const listener of eventListeners) listener(event);
    },
  };
  return client;
}

const connected = { status: 'connected', health: {} } as HostConnectionState;

describe('trayFeed', () => {
  let client: ReturnType<typeof fakeClient>;
  let heard: TrayInputs[];
  let update: UpdateState | undefined;
  let updateListener: () => void;
  let feed: ReturnType<typeof trayFeed>;

  beforeEach(() => {
    vi.useFakeTimers();
    client = fakeClient();
    heard = [];
    update = undefined;
    feed = trayFeed({
      client: client as never,
      updates: {
        state: () => update,
        onState: (listener) => {
          updateListener = listener;
        },
      },
      pause: {
        state: { paused: false },
        onChange: () => undefined,
      },
      onChange: (inputs) => heard.push(inputs),
      now: () => new Date('2026-12-10T10:00:00Z'),
    });
  });
  afterEach(() => {
    feed.close();
    vi.useRealTimers();
  });

  it('lists the runs and the next reminder when the host connects', async () => {
    client.runs = [
      run('a', 'waiting', 1),
      run('b', 'running', 2),
      run('c', 'done', 3),
    ];
    client.reminder = '2026-12-10T15:00:00.000Z';
    client.setState(connected);
    await vi.waitFor(() => expect(feed.inputs().working).toBe(1));
    expect(feed.inputs()).toMatchObject({
      host: 'connected',
      waiting: [{ id: 'a', title: 'Run a' }],
      nextReminder: '2026-12-10T15:00:00.000Z',
    });
  });

  it('follows run changes, newest waiting run first, ignoring older news', async () => {
    client.setState(connected);
    await Promise.resolve();
    client.emit({
      type: 'event',
      event: 'runs.changed',
      data: { run: run('a', 'waiting', 1) },
    });
    client.emit({
      type: 'event',
      event: 'runs.changed',
      data: { run: run('b', 'waiting', 5) },
    });
    client.emit({
      type: 'event',
      event: 'runs.changed',
      data: { run: run('a', 'running', 0) },
    });
    expect(feed.inputs().waiting.map((r) => r.id)).toEqual(['b', 'a']);
    client.emit({
      type: 'event',
      event: 'runs.changed',
      data: { run: run('b', 'running', 6) },
    });
    expect(feed.inputs().waiting.map((r) => r.id)).toEqual(['a']);
    expect(feed.inputs().working).toBe(1);
  });

  it('asks for the next reminder once after a burst of task changes', async () => {
    client.setState(connected);
    await Promise.resolve();
    client.calls = [];
    for (let i = 0; i < 5; i++)
      client.emit({ type: 'event', event: 'tasks.remindersDue', data: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.calls).toEqual(['tasks.nextReminder']);
  });

  it('greys while the host is away and follows the update', () => {
    client.setState(connected);
    client.setState({
      status: 'reconnecting',
      attempt: 1,
      retryInMs: 500,
      reason: 'gone',
    });
    expect(heard.at(-1)?.host).toBe('restarting');
    update = {
      current: '0.1.1',
      status: 'ready',
      version: '0.1.2',
    };
    updateListener();
    expect(heard.at(-1)?.update).toEqual({ status: 'ready', version: '0.1.2' });
  });

  it('keeps a run heard of while the list was on its way', async () => {
    let answer: (runs: AgentRun[]) => void = () => undefined;
    client.call.mockImplementation((method: string) =>
      method === 'runs.list'
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(null),
    );
    client.setState(connected);
    client.emit({
      type: 'event',
      event: 'runs.changed',
      data: {
        run: {
          ...run('new', 'waiting', 0),
          updatedAt: '2026-12-10T10:00:05.000Z',
        },
      },
    });
    answer([run('old', 'running', 1)]);
    await vi.waitFor(() => expect(feed.inputs().working).toBe(1));
    expect(feed.inputs().waiting.map((r) => r.id)).toEqual(['new']);
  });
});
