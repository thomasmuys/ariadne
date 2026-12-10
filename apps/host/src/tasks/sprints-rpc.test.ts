import { afterEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
});

describe('sprints over RPC', () => {
  it('plans and closes a sprint, and tells other clients', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);
    const sprint = result<{ id: string }>(
      await app.call('sprints.create', {
        name: '  Sprint   1 ',
        startDate: '2026-12-14',
        endDate: '2026-12-27',
      }),
    );
    const task = result<{ id: string }>(
      await app.call('tasks.create', { title: 'Carry me' }),
    );
    expect(
      await app.call('tasks.setFields', { id: task.id, sprintId: sprint.id }),
    ).toMatchObject({ result: { sprintId: sprint.id } });
    expect(
      await app.call('sprints.create', {
        name: 'Backwards',
        startDate: '2026-12-14',
        endDate: '2026-12-01',
      }),
    ).toMatchObject({
      error: {
        code: 'bad_request',
        message: 'A sprint must end on or after the day it starts.',
      },
    });

    expect(
      await app.call('sprints.close', { id: sprint.id, carryTo: null }),
    ).toMatchObject({ result: { carried: 1, sprint: { name: 'Sprint 1' } } });
    expect(result(await other.call('sprints.list'))).toMatchObject([
      { id: sprint.id, name: 'Sprint 1' },
    ]);
    expect(
      other.events.filter((event) => event.event === 'tasks.changed'),
    ).toHaveLength(4);
    app.socket.close();
    other.socket.close();
  });
});
