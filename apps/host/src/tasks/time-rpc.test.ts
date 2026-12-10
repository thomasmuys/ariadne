import { hostSubprotocols, HostEvent, RpcResponse } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startHost, type RunningHost } from '../server.ts';
import { createHostToken } from '../token.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
});

/** A client that keeps answers and events apart. */
async function client(url: string) {
  const socket = new WebSocket(url, hostSubprotocols(TOKEN));
  socket.on('error', () => {});
  await new Promise((resolve) => socket.once('open', resolve));
  const events: HostEvent[] = [];
  const waiting = new Map<string, (response: RpcResponse) => void>();
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString()) as { type: string };
    if (message.type === 'event') events.push(HostEvent.parse(message));
    else {
      const response = RpcResponse.parse(message);
      waiting.get(response.id ?? '')?.(response);
    }
  });
  let next = 0;
  return {
    socket,
    events,
    call(method: string, params?: unknown): Promise<RpcResponse> {
      const id = String((next += 1));
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

const result = <T>(response: RpcResponse): T =>
  ('result' in response ? response.result : undefined) as T;

describe('time entries over RPC', () => {
  it('starts and stops a timer and tells every client, the caller too', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await client(host.url);
    const other = await client(host.url);
    const task = result<{ id: string }>(
      await app.call('tasks.create', { title: 'Write the design doc' }),
    );

    const entry = result<{ id: string }>(
      await app.call('timeEntries.start', { taskId: task.id }),
    );
    expect(result(await other.call('timeEntries.running'))).toMatchObject({
      entry: { id: entry.id, taskId: task.id, endedAt: null },
      taskKey: 'T-1',
      taskTitle: 'Write the design doc',
    });
    await app.call('timeEntries.stop', { id: entry.id });
    expect(result(await other.call('timeEntries.running'))).toBeNull();
    expect(
      await app.call('timeEntries.add', {
        taskId: task.id,
        startedAt: '2026-12-01T09:00:00.000Z',
        endedAt: '2026-12-01T08:00:00.000Z',
      }),
    ).toMatchObject({
      error: {
        code: 'bad_request',
        message: 'An entry must end after it starts.',
      },
    });
    const listed = result<unknown[]>(
      await other.call('timeEntries.list', { taskId: task.id }),
    );
    expect(listed).toHaveLength(1);

    const changed = {
      type: 'event',
      event: 'timeEntries.changed',
      data: { taskIds: [task.id] },
    };
    const timeEvents = (events: HostEvent[]) =>
      events.filter((event) => event.event === 'timeEntries.changed');
    expect(timeEvents(app.events)).toEqual([changed, changed]);
    expect(timeEvents(other.events)).toEqual([changed, changed]);
    app.socket.close();
    other.socket.close();
  });
});
