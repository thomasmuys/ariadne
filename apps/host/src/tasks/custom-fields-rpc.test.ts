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

interface Field {
  id: string;
  choices: { id: string; name: string }[];
}

describe('custom fields over RPC', () => {
  it('adds a field, sets it on a task and tells other clients', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);
    const project = result<{ id: string }>(
      await app.call('projects.create', { name: 'Game' }),
    );
    const field = result<Field>(
      await app.call('customFields.create', {
        projectId: project.id,
        name: '  Engine ',
        type: 'choice',
        choices: ['Unity', 'Godot'],
      }),
    );
    const godot = field.choices[1]?.id;
    const task = result<{ id: string }>(
      await app.call('tasks.create', { title: 'Port', projectId: project.id }),
    );
    expect(
      await app.call('tasks.setFields', {
        id: task.id,
        fieldValues: { [field.id]: godot },
      }),
    ).toMatchObject({ result: { fieldValues: { [field.id]: godot } } });
    expect(
      await app.call('customFields.create', {
        projectId: project.id,
        name: 'Points',
        type: 'number',
        choices: ['One'],
      }),
    ).toMatchObject({
      error: {
        code: 'bad_request',
        message: 'Only a choice field has choices.',
      },
    });

    expect(result(await other.call('customFields.list'))).toMatchObject([
      { id: field.id, name: 'Engine', type: 'choice' },
    ]);
    expect(
      await app.call('customFields.delete', { id: field.id }),
    ).toMatchObject({ result: { deleted: field.id } });
    // Answered once every event sent before it has arrived.
    await other.call('health');
    expect(
      other.events.filter((event) => event.event === 'tasks.changed'),
    ).toHaveLength(4);
    app.socket.close();
    other.socket.close();
  });
});
