import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { agentRuns } from '../db/schema.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from './store.ts';

const RUN = '00000000-0000-4000-8000-00000000000a';

let database: OpenedDatabase;
let tasks: TaskStore;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  database.db
    .insert(agentRuns)
    .values({
      id: RUN,
      folder: '/game',
      title: 'Plan the table',
      permissionMode: 'plan',
      status: 'done',
      createdAt: '2026-12-11T00:00:00.000Z',
      updatedAt: '2026-12-11T00:00:00.000Z',
    })
    .run();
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
});

async function call(name: string, args: Record<string, unknown>) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

describe('tasks from a run’s plan, for agents', () => {
  it('makes a task that links back to the run, and reads the link', async () => {
    const made = await call('create_task', {
      title: 'Add the table',
      from_run: RUN,
    });
    expect(made.isError).toBe(false);
    const [task] = tasks.list();
    expect(task?.fromRun).toBe(RUN);
    expect((await call('read_task', { task: task!.key })).text).toContain(
      `Made from the plan of agent run ${RUN}.`,
    );
    tasks.add('Made by hand');
    const listed = (await call('list_tasks', { from_run: RUN })).text;
    expect(listed).toContain('Add the table');
    expect(listed).not.toContain('Made by hand');
  });

  it('refuses a run that does not exist, making nothing', async () => {
    const made = await call('create_task', {
      title: 'Add the table',
      from_run: '00000000-0000-4000-8000-00000000000b',
    });
    expect(made).toEqual({ text: 'Run not found', isError: true });
    expect(tasks.list()).toEqual([]);
  });
});
