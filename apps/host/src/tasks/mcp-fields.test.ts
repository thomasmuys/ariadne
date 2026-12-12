import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { startMcp, type RunningMcp } from '../mcp.ts';
import { Databases } from '../databases/databases.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from './store.ts';

const TOKEN = 'a'.repeat(43);
let database: OpenedDatabase;
let tasks: TaskStore;
let projects: ProjectStore;
let pages: PageStore;
let mcp: RunningMcp;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  mcp = await startMcp({ pages, tasks, projects, token: TOKEN, port: 0 });
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }),
  );
});
afterEach(async () => {
  await client.close();
  await mcp.close();
  database.close();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

describe('custom fields for agents', () => {
  it('lists a project’s fields, and sets and reads them by name', async () => {
    const game = projects.create('Game', '🎮');
    tasks.fields.create({
      projectId: game.id,
      name: 'Engine',
      type: 'choice',
      choices: ['Unity', 'Godot'],
    });
    tasks.fields.create({ projectId: game.id, name: 'Points', type: 'number' });
    tasks.fields.create({ projectId: game.id, name: 'Build', type: 'text' });
    const task = tasks.create('Port', 'todo', undefined, {
      projectId: game.id,
    });

    expect((await call('list_task_fields', { project: 'game' })).text).toBe(
      'Task properties of 🎮 Game:\n- Engine (Select: Unity, Godot)\n- Points (Number)\n- Build (Text)',
    );
    expect((await call('list_task_fields')).text).toBe(
      'Task properties by project:\n\n🎮 Game:\n- Engine (Select: Unity, Godot)\n- Points (Number)\n- Build (Text)',
    );

    expect(
      await call('update_task', {
        task: task.key,
        fields: { engine: 'godot', Points: '3', Build: 42 },
      }),
    ).toEqual({
      text: `${task.key} now has Engine: Godot, Points: 3, Build: 42.`,
      isError: false,
    });
    expect((await call('read_task', { task: task.key })).text).toContain(
      'Status: To do, Engine: Godot, Points: 3, Build: 42',
    );
    expect((await call('list_tasks')).text).toContain(
      '{Engine: Godot, Points: 3, Build: 42}',
    );

    expect(
      await call('update_task', {
        task: task.key,
        fields: { Engine: 'Unreal' },
      }),
    ).toEqual({
      text: 'Engine has no option “Unreal”. Its options: Unity, Godot.',
      isError: true,
    });
    expect(
      await call('update_task', { task: task.key, fields: { Size: 'L' } }),
    ).toEqual({
      text: "This task's project has no property called “Size”. Its properties: Engine, Points, Build.",
      isError: true,
    });
    expect(
      await call('update_task', { task: task.key, fields: { Engine: null } }),
    ).toEqual({
      text: `${task.key} now has Points: 3, Build: 42.`,
      isError: false,
    });
  });

  it('sets and reads task properties of every type by name (#1162)', async () => {
    const game = projects.create('Game', '🎮');
    const task = tasks.create('Port', 'todo', undefined, {
      projectId: game.id,
    });
    const other = tasks.create('Ship', 'todo', undefined, {
      projectId: game.id,
    });
    const databases = new Databases(database.db, pages, tasks);
    databases.rows.addProperty(game.id, {
      name: 'Tags',
      type: 'multiSelect',
      choices: ['UI', 'Bug'],
    });
    databases.rows.addProperty(game.id, { name: 'Reviewed', type: 'checkbox' });
    databases.rows.addProperty(game.id, { name: 'Window', type: 'date' });
    databases.rows.addProperty(game.id, {
      name: 'After',
      type: 'relation',
      relation: { to: 'tasks' },
    });

    expect((await call('list_task_fields', { project: 'game' })).text).toBe(
      'Task properties of 🎮 Game:\n- Tags (Multi-select: UI, Bug)\n- Reviewed (Checkbox)\n- Window (Date)\n- After (Relation)',
    );
    expect(
      await call('update_task', {
        task: task.key,
        fields: {
          tags: ['ui', 'Bug'],
          Reviewed: true,
          Window: '2027-01-04 → 2027-01-08',
          After: [other.key],
        },
      }),
    ).toEqual({
      text: `${task.key} now has Tags: UI, Bug, Reviewed: Yes, Window: 2027-01-04 → 2027-01-08, After: ${other.key} Ship.`,
      isError: false,
    });
    expect((await call('read_task', { task: task.key })).text).toContain(
      `Reviewed: Yes, Window: 2027-01-04 → 2027-01-08, After: ${other.key} Ship`,
    );
    expect(
      (await call('update_task', { task: task.key, fields: { Tags: 'Art' } }))
        .text,
    ).toBe('Tags has no option “Art”. Its options: UI, Bug.');
  });
});
