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
  // Noon, so the local day is the 11th in any time zone a machine has.
  vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  const server = workspaceServer({ pages: new PageStore(database.db), tasks });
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

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', failed: !!result.isError };
}

describe('Today tools', () => {
  it('lists an empty Today with the day', async () => {
    expect(await call('list_today')).toEqual({
      text: 'Today is 2026-12-11.\n\nNothing is planned for today yet.',
      failed: false,
    });
  });

  it('plans, reorders and lists Today, and From yesterday apart', async () => {
    const [a, b, c] = ['Trailer', 'Press kit', 'Store page'].map((title) =>
      tasks.create(title),
    );
    tasks.today.plan([c!.id], { day: '2026-12-10' });
    const planned = await call('plan_today', { tasks: ['T-2', 'T-1'] });
    expect(planned.text).toContain('Put T-2, T-1 in Today.');
    await call('plan_today', { tasks: ['t-1'], index: 0 });
    expect((await call('list_today')).text).toBe(
      [
        'Today is 2026-12-11.',
        '',
        'Today:',
        `- T-1 [todo] Trailer (id: ${a!.id})`,
        `- T-2 [todo] Press kit (id: ${b!.id})`,
        '',
        'From yesterday (not done):',
        `- T-3 [todo] Store page (id: ${c!.id})`,
      ].join('\n'),
    );
    // Planning a task from yesterday keeps it for today.
    await call('plan_today', { tasks: ['T-3'] });
    expect(tasks.today.lists('2026-12-11').fromYesterday).toEqual([]);
  });

  it('takes tasks out of Today, and says when they were not in it', async () => {
    tasks.create('Trailer');
    await call('plan_today', { tasks: ['T-1'] });
    expect(await call('remove_from_today', { tasks: ['T-1'] })).toEqual({
      text: 'Took T-1 out of Today.',
      failed: false,
    });
    expect(await call('remove_from_today', { tasks: ['T-1'] })).toEqual({
      text: 'T-1 is not in Today.',
      failed: true,
    });
    expect(await call('plan_today', { tasks: ['T-9'] })).toEqual({
      text: 'No task T-9',
      failed: true,
    });
  });
});
