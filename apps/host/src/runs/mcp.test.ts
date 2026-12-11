import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { RunRecords } from './records/records.ts';
import { RunSearch } from './records/search.ts';

let database: OpenedDatabase;
let records: RunRecords;
let projects: ProjectStore;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  const pages = new PageStore(database.db);
  const tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  records = new RunRecords({
    db: database.db,
    now: () => new Date(),
    pendingOf: () => [],
  });
  const server = workspaceServer({
    pages,
    tasks,
    projects,
    runSearch: new RunSearch(database.db),
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  await projects.folderChecks();
  database.close();
});

let n = 0;
function store(
  title: string,
  projectId: string | null,
  status: 'done' | 'failed',
  said: string,
): string {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const at = new Date(Date.UTC(2026, 11, 10, 9, n)).toISOString();
  records.insert({
    id,
    projectId,
    folder: '/work',
    title,
    permissionMode: 'ask',
    status,
    createdAt: at,
    updatedAt: at,
  });
  records.append(id, [
    { kind: 'user', text: title },
    { kind: 'text', text: said },
  ]);
  return id;
}

async function find(
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const result = (await client.callTool({
    name: 'find_runs',
    arguments: args,
  })) as { content: { text: string }[]; isError?: boolean };
  return {
    text: result.content[0]?.text ?? '',
    isError: result.isError ?? false,
  };
}

describe('find_runs', () => {
  it('finds runs by words, project and state, with where the words matched', async () => {
    const game = projects.create('Game');
    const jump = store('Fix the jump', game.id, 'done', 'Gravity was off.');
    store('Fix the menu', null, 'failed', 'Not signed in.');

    expect((await find({ query: 'gravity' })).text).toBe(
      `- Fix the jump (id: ${jump}) · done · claude · started 2026-12-10T09:01:00.000Z\n  **Gravity** was off.`,
    );
    expect((await find({ project: 'Game' })).text).toMatch(/^- Fix the jump/);
    expect((await find({ state: 'failed' })).text).toMatch(/^- Fix the menu/);
    expect((await find({ query: 'nothing' })).text).toBe(
      'No runs match “nothing”.',
    );
    expect(await find({ project: 'Nowhere' })).toEqual({
      text: 'No project called “Nowhere”. list_projects shows them all.',
      isError: true,
    });
  });
});
