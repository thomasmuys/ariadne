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

describe('changing several tasks over RPC', () => {
  it('changes, undoes and deletes tasks, and tells other clients', async () => {
    host = await startHost({ token: TOKEN, databasePath: ':memory:', port: 0 });
    const app = await connectClient(host.url, TOKEN);
    const other = await connectClient(host.url, TOKEN);
    const ids: string[] = [];
    for (const title of ['A', 'B', 'C']) {
      ids.push(
        result<{ id: string }>(await app.call('tasks.create', { title })).id,
      );
    }
    const changed = result<{ changed: unknown[]; undo: string }>(
      await app.call('tasks.changeMany', {
        ids,
        change: { field: 'priority', priority: 'high' },
      }),
    );
    expect(changed.changed).toHaveLength(3);
    expect(
      result(await app.call('tasks.undoMany', { undo: changed.undo })),
    ).toEqual({});
    expect(
      result<{ priority: string }[]>(await other.call('tasks.list')).map(
        (t) => t.priority,
      ),
    ).toEqual(['none', 'none', 'none']);
    expect(
      await app.call('tasks.changeMany', {
        ids: [ids[0], ids[0]],
        change: { field: 'priority', priority: 'high' },
      }),
    ).toMatchObject({ error: { code: 'invalid_params' } });
    expect(
      result(await app.call('tasks.deleteMany', { ids: ids.slice(1) })),
    ).toEqual({ deleted: ids.slice(1), trashed: ids.slice(1) });
    expect(result(await other.call('tasks.list'))).toHaveLength(1);
    expect(result(await other.call('tasks.listTrash'))).toHaveLength(2);
    const { restored } = result<{ restored: unknown[] }>(
      await app.call('tasks.untrash', { ids: ids.slice(1) }),
    );
    expect(restored).toHaveLength(2);
    expect(result(await other.call('tasks.list'))).toHaveLength(3);
    // Creates, the change, its undo, the delete and the restore.
    expect(
      other.events.filter((event) => event.event === 'tasks.changed'),
    ).toHaveLength(7);
    app.socket.close();
    other.socket.close();
  });
});
