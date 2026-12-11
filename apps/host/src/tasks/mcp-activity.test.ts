import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let client: Client;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T14:00:00Z'));
  database = openDatabase(':memory:');
  const pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  // The assistant's own tools, as the chat gets them.
  const server = workspaceServer({
    pages,
    tasks,
    actor: { kind: 'assistant' },
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  database.close();
  vi.useRealTimers();
});

async function call(name: string, args: Record<string, unknown>) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
  };
  return result.content[0]?.text ?? '';
}

describe('read_task_activity', () => {
  it('reads what happened to a task, the assistant’s own changes named as one entry', async () => {
    const task = tasks.create('Fix the jump');
    await call('update_task', {
      task: 'T-1',
      status: 'doing',
      priority: 'high',
      title: 'Fix the double jump',
    });
    expect(await call('read_task_activity', { task: 'T-1' })).toBe(
      [
        'Activity of T-1 “Fix the double jump”, newest first ("You" is the user):',
        '- #2 2026-12-10T14:00:00.000Z: The assistant renamed it from “Fix the jump” to “Fix the double jump”, moved it from To do to Doing and set the priority to High.',
        '- #1 2026-12-10T14:00:00.000Z: You created the task.',
      ].join('\n'),
    );
    expect(tasks.activity.list(task.id).entries).toHaveLength(2);
  });

  it('says where to read further back', async () => {
    tasks.create('Busy');
    for (let i = 1; i <= 3; i += 1) tasks.rename(tasks.find('T-1').id, `B${i}`);
    const first = await call('read_task_activity', { task: 'T-1', limit: 2 });
    expect(first).toContain('pass before: 3 to read them');
    expect(
      await call('read_task_activity', { task: 'T-1', before: 3 }),
    ).toContain('#2');
    expect(await call('read_task_activity', { task: 'T-1', before: 1 })).toBe(
      'T-1 has no older activity.',
    );
  });
});
