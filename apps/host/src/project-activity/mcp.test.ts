import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';

let database: OpenedDatabase;
let workspace: Workspace;
let client: Client;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T14:00:00.000Z'));
  database = openDatabase(':memory:');
  workspace = openWorkspace(database.db, {});
  const server = workspaceServer({
    pages: workspace.pages,
    tasks: workspace.tasks,
    projects: workspace.projects,
    activity: workspace.activity,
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

async function call(args: Record<string, unknown>) {
  const result = (await client.callTool({
    name: 'read_project_activity',
    arguments: args,
  })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? '', error: !!result.isError };
}

describe('read_project_activity', () => {
  it('reads what happened in a project lately, with who did it and ids', async () => {
    const project = workspace.projects.create('Game', '🎮', []);
    const task = workspace.tasks.create('Fix the jump', 'todo', undefined, {
      projectId: project.id,
    });
    workspace.tasks.move(task.id, { status: 'done', index: 0 });

    expect(await call({ project: 'Game' })).toEqual({
      error: false,
      text: `Activity in 🎮 Game in the last 7 days, newest first:\n- 2026-12-10 14:00 You finished ${task.key} Fix the jump. (task id: ${task.id})`,
    });
  });

  it('says when nothing happened, and when older activity is left', async () => {
    const project = workspace.projects.create('Game', '', []);
    const task = workspace.tasks.create('Old', 'todo', undefined, {
      projectId: project.id,
    });
    vi.setSystemTime(new Date('2026-11-01T10:00:00.000Z'));
    workspace.tasks.move(task.id, { status: 'done', index: 0 });
    vi.setSystemTime(new Date('2026-12-10T14:00:00.000Z'));

    expect(await call({ project: 'Game', days: 1 })).toEqual({
      error: false,
      text: 'Nothing happened in Game in the last 1 day.\nThere is older activity: ask for more days.',
    });
    expect((await call({ project: 'Game', days: 60 })).text).toContain(
      'You finished',
    );
  });

  it('refuses a project it cannot find', async () => {
    expect(await call({ project: 'Nope' })).toMatchObject({ error: true });
  });
});
