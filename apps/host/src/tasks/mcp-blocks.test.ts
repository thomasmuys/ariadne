import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  const pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  const server = workspaceServer({ pages, tasks });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  database.close();
});

async function call(name: string, args: Record<string, unknown>) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

describe('blocking links for agents', () => {
  it('sets, reads and clears the tasks blocking a task and those it blocks', async () => {
    const inventory = tasks.add('Inventory');
    const saves = tasks.add('Save system');
    const menu = tasks.add('Menu');

    expect(
      (await call('update_task', { task: 'T-2', blocked_by: ['t-1'] })).text,
    ).toBe('T-2 is blocked by T-1 (to do).');
    expect(
      (await call('update_task', { task: 'T-2', blocks: [menu.id] })).text,
    ).toBe('T-2 is blocked by T-1 (to do) and blocks T-3.');
    expect(tasks.get(saves.id).blockedBy).toEqual([inventory.id]);
    expect(tasks.get(menu.id).blockedBy).toEqual([saves.id]);

    const read = (await call('read_task', { task: 'T-2' })).text;
    expect(read).toContain(
      'Status: To do, blocked by: T-1 (to do), blocks: T-3 (id:',
    );
    tasks.move(inventory.id, { status: 'done' });
    expect((await call('list_tasks', { status: 'all' })).text).toContain(
      '- T-2 [todo] Save system {blocked by: T-1 (done), blocks: T-3}',
    );

    expect(
      (await call('update_task', { task: 'T-2', blocked_by: [], blocks: [] }))
        .text,
    ).toBe('T-2 has no blocking links.');
  });

  it('says why a link is refused and changes nothing', async () => {
    tasks.add('A');
    tasks.add('B');
    await call('update_task', { task: 'T-1', blocks: ['T-2'] });
    expect(await call('update_task', { task: 'T-2', blocks: ['T-1'] })).toEqual(
      { text: 'T-1 blocks T-2 already.', isError: true },
    );
    expect(await call('update_task', { task: 'T-1', blocks: ['T-1'] })).toEqual(
      { text: 'A task cannot block itself.', isError: true },
    );
    expect(await call('update_task', { task: 'T-1', blocks: ['T-9'] })).toEqual(
      { text: 'No task T-9', isError: true },
    );
    expect(tasks.list().map((t) => t.blockedBy.length)).toEqual([0, 1]);
  });
});
