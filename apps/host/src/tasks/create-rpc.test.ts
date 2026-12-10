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

describe('tasks.create over RPC', () => {
  it('makes a task with the project, priority, due date and reminder given', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const project = result<{ id: string }>(
      await app.call('projects.create', { name: 'Cave Game' }),
    );

    const task = result(
      await app.call('tasks.create', {
        title: 'Call Jonas',
        projectId: project.id,
        priority: 'high',
        dueDate: '2026-12-11',
        remindAt: '2026-12-11T13:00:00.000Z',
      }),
    );

    expect(task).toMatchObject({
      title: 'Call Jonas',
      projectId: project.id,
      priority: 'high',
      dueDate: '2026-12-11',
      remindAt: '2026-12-11T13:00:00.000Z',
    });
    expect(result(await app.call('tasks.list'))).toEqual([task]);
  });

  it('refuses a due date that is not a day', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const answer = await app.call('tasks.create', {
      title: 'Call Jonas',
      dueDate: '11 Dec',
    });
    expect(answer).toMatchObject({ error: expect.anything() });
    expect(result(await app.call('tasks.list'))).toEqual([]);
  });
});
