// What clients hear of changes to the page tree, page contents and tasks.
import type { HostEvent, Page, PageVersion, Task } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { startHost, type RunningHost } from './server.ts';
import { connectClient, listChanged, result } from './test-client.ts';
import { createHostToken } from './token.ts';

const TOKEN = createHostToken();
let host: RunningHost | undefined;

afterEach(async () => {
  await host?.close();
  host = undefined;
});

/** Two clients of a fresh in-memory host. */
async function twoClients(versionPauseMs?: number) {
  host = await startHost({
    token: TOKEN,
    databasePath: ':memory:',
    port: 0,
    ...(versionPauseMs ? { versionPauseMs } : {}),
  });
  const writer = await connectClient(host.url, TOKEN);
  const reader = await connectClient(host.url, TOKEN);
  return { writer, reader };
}

/** A Yjs update, as the clients send it. */
function anUpdate(): string {
  const doc = new Y.Doc();
  doc.getXmlFragment('content').insert(0, [new Y.XmlText('Notes')]);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
}

describe('change events', () => {
  it('tells every client of tree changes, and others of edits to pages they watch', async () => {
    const { writer, reader } = await twoClients();
    const page = result<Page>(await writer.call('pages.create'));
    await reader.call('pages.watch', { ids: [page.id] });
    const fromWriter = writer.events.length;
    const fromReader = reader.events.length;

    const update = anUpdate();
    await writer.call('pages.update', { id: page.id, update });
    await writer.call('pages.rename', { id: page.id, title: 'Renamed' });
    // A page the reader does not watch: only the tree event reaches it.
    const other = result<Page>(await writer.call('pages.create'));
    await writer.call('pages.update', { id: other.id, update });
    // Answered once every event sent before it has arrived.
    await reader.call('health');

    // Tree changes carry the pages they touched, to every client.
    const renamed = listChanged('pages.changed', 2, [
      { id: page.id, title: 'Renamed' },
    ]);
    const added = listChanged('pages.changed', 3, [{ id: other.id }]);
    expect(reader.events.slice(fromReader)).toEqual([
      { type: 'event', event: 'page.updated', data: { id: page.id, update } },
      renamed,
      added,
    ]);
    // The writer hears its own tree changes, never its own edits.
    expect(writer.events.slice(fromWriter)).toEqual([renamed, added]);
    writer.socket.close();
    reader.socket.close();
  });

  it('serves tasks and tells every client which tasks changed', async () => {
    const { writer, reader } = await twoClients();
    const created = await writer.call('tasks.create', {
      title: 'Write the design doc',
    });
    expect(created).toMatchObject({
      result: { key: 'T-1', status: 'todo', title: 'Write the design doc' },
    });
    const taskId = result<Task>(created).id;
    await writer.call('tasks.move', { id: taskId, status: 'done', index: 0 });
    const update = anUpdate();
    await writer.call('tasks.update', { id: taskId, update });
    expect(await writer.call('tasks.list')).toMatchObject({
      result: [{ id: taskId, status: 'done' }],
    });
    expect(
      await writer.call('tasks.rename', {
        id: '00000000-0000-4000-8000-000000000000',
        title: 'x',
      }),
    ).toMatchObject({
      error: { code: 'bad_request', message: 'Task not found' },
    });
    await writer.call('tasks.delete', { id: taskId });
    await reader.call('health');

    const changed = (version: number, status: string) =>
      listChanged('tasks.changed', version, [{ id: taskId, status }]);
    // Deleting puts it in the trash.
    const deleted = listChanged('tasks.changed', 3, [], {
      removed: [taskId],
      trash: true,
    });
    expect(reader.events).toEqual([
      changed(1, 'todo'),
      changed(2, 'done'),
      { type: 'event', event: 'task.updated', data: { id: taskId, update } },
      deleted,
    ]);
    // The writer hears its own list changes, never its own edits.
    expect(writer.events).toEqual([
      changed(1, 'todo'),
      changed(2, 'done'),
      deleted,
    ]);
    writer.socket.close();
    reader.socket.close();
  });

  it("keeps a suggestion a window took as the assistant's change, without echoing it", async () => {
    const { writer, reader } = await twoClients(20);
    const page = result<Page>(await writer.call('pages.create'));
    await reader.call('pages.watch', { ids: [page.id] });
    await writer.call('pages.watch', { ids: [page.id] });
    const doc = new Y.Doc();
    const content = doc.getXmlFragment('content');
    const send = (by?: 'ai') =>
      writer.call('pages.update', {
        id: page.id,
        update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
        ...(by ? { by } : {}),
      });
    content.insert(0, [new Y.XmlText('Teh cat.')]);
    result(await send());
    const fromWriter = writer.events.length;
    const fromReader = reader.events.length;
    (content.get(0) as Y.XmlText).delete(0, 3);
    (content.get(0) as Y.XmlText).insert(0, 'The');
    result(await send('ai'));
    await reader.call('health');
    await writer.call('health');
    // Other windows hear it as the assistant's; the one that took it, not at all.
    const edits = (events: HostEvent[]) =>
      events.filter((event) => event.event === 'page.updated');
    expect(edits(reader.events.slice(fromReader))).toMatchObject([
      { data: { id: page.id, by: 'ai' } },
    ]);
    expect(edits(writer.events.slice(fromWriter))).toEqual([]);
    await expect
      .poll(
        async () =>
          result<PageVersion[]>(
            await writer.call('pages.history', { id: page.id }),
          ).length,
      )
      .toBe(2);
    const versions = result<PageVersion[]>(
      await writer.call('pages.history', { id: page.id }),
    );
    expect(versions.map((version) => version.author)).toEqual(['ai', 'user']);
    writer.socket.close();
    reader.socket.close();
  });
});
