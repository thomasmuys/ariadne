import type {
  CustomField,
  SavedView,
  Sprint,
  Task,
  TaskLabel,
} from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

let host: RunningHost;
let client: Client;
let app: Awaited<ReturnType<typeof connectClient>>;

beforeEach(async () => {
  const token = createHostToken();
  host = await startHost({
    token,
    databasePath: ':memory:',
    port: 0,
    mcp: { token, port: 0 },
  });
  app = await connectClient(host.url, token);
  client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(host.mcpUrl!), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
});
afterEach(async () => {
  app.socket.close();
  await client.close();
  await host.close();
});

async function call(
  name: string,
  args: Record<string, unknown> = {},
  error = false,
) {
  const answer = await client.callTool({ name, arguments: args });
  const content = answer.content as { text: string }[];
  const line = content[0]!.text;
  expect(!!answer.isError, line).toBe(error);
  return line;
}

const list = async <T>(method: string) => result<T[]>(await app.call(method));
const task = async (title: string, fields: object = {}) =>
  result<Task>(await app.call('tasks.create', { title, ...fields }));
const project = async () =>
  result<{ id: string }>(await app.call('projects.create', { name: 'Game' }));

describe('task planning through the agent server, seen by the open app', () => {
  it('creates a label once, renames and recolours it on tasks, and removes it', async () => {
    expect(await call('list_labels')).toContain('No task labels');
    await call('create_label', { name: '  Bug ', color: 'red' });
    const again = await call('create_label', { name: 'bug', color: 'blue' });
    expect(again).toContain('Bug (red');
    const labels = await list<TaskLabel>('taskLabels.list');
    expect(labels).toHaveLength(1);
    const id = labels[0]!.id;
    const t = await task('Repair');
    await call('update_task', { task: t.key, labels: ['Bug'] });
    await call('update_label', { id, name: 'Fix', color: 'teal' });
    expect(await call('list_labels')).toContain(`Fix (teal, id: ${id})`);
    expect(await call('read_task', { task: t.key })).toContain('labels: Fix');
    await call('delete_label', { id });
    expect(await list<Task>('tasks.list')).toMatchObject([{ labels: [] }]);
    await call('delete_label', { id }, true);
  });

  it('plans tasks together, refuses partial plans and carries only unfinished work to another sprint', async () => {
    const a = await task('Build');
    const b = await task('Ship', { status: 'done' });
    const epic = await task('Release', { kind: 'epic' });
    const dates = { start_date: '2026-03-01', end_date: '2026-03-14' };
    await call(
      'create_sprint',
      { name: 'A', ...dates, tasks: [a.key, epic.key] },
      true,
    );
    expect(await list<Sprint>('sprints.list')).toEqual([]);
    expect(
      (await list<Task>('tasks.list')).find((t) => t.id === a.id)?.sprintId,
    ).toBeNull();
    await call('create_sprint', { name: 'A', ...dates, tasks: [a.key] });
    const id = (await list<Sprint>('sprints.list'))[0]!.id;
    await call('update_sprint', { id, end_date: '2026-02-01' }, true);
    await call('update_sprint', { id, name: 'March', tasks: [b.id] });
    const listed = await call('list_sprints');
    expect(listed).toContain('Current: March');
    expect(listed).toContain(`Tasks: ${a.key}, ${b.key}`);
    await call('create_sprint', {
      name: 'B',
      start_date: '2026-03-15',
      end_date: '2026-03-28',
    });
    const next = (await list<Sprint>('sprints.list'))[1]!.id;
    expect(await call('close_sprint', { id, carry_to: next })).toContain(
      'Moved 1',
    );
    await call('update_sprint', { id, name: 'Closed' }, true);
    const rows = await list<Task>('tasks.list');
    expect(rows.find((t) => t.id === a.id)?.sprintId).toBe(next);
    expect(rows.find((t) => t.id === b.id)?.sprintId).toBe(id);
    expect(await call('read_task_activity', { task: a.key })).toMatch(/agent/i);
    await call('update_sprint', { id: next, remove_tasks: [a.key] });
    await call('delete_sprint', { id });
    expect((await list<Task>('tasks.list')).every((t) => !t.sprintId)).toBe(
      true,
    );
  });

  it('keeps task values on a choice rename, and deletes the field with its values', async () => {
    const game = await project();
    const t = await task('Port', { projectId: game.id });
    const field = {
      project: 'game',
      name: 'Platform',
      type: 'choice',
      choices: ['PC', 'Mac'],
    };
    await call('create_task_field', field);
    await call('create_task_field', field, true);
    const { id, choices } = (await list<CustomField>('customFields.list'))[0]!;
    const listed = await call('list_task_fields', {
      project: game.id,
      include_ids: true,
    });
    expect(listed).toContain(id);
    expect(listed).toContain(choices[0]!.id);
    await call('update_task', { task: t.key, fields: { Platform: 'PC' } });
    await call('update_task_field', {
      id,
      name: 'Target',
      choices: [{ id: choices[0]!.id, name: 'Windows' }, { name: 'Mac' }],
    });
    expect(await call('read_task', { task: t.key })).toContain(
      'Target: Windows',
    );
    expect(
      (await list<CustomField>('customFields.list'))[0]!.choices[1],
    ).toEqual(choices[1]);
    await call('delete_task_field', { id });
    expect(await list<CustomField>('customFields.list')).toEqual([]);
    expect((await list<Task>('tasks.list'))[0]!.fieldValues).toEqual({});
  });

  it('lists project and workspace tabs separately and announces the new settings', async () => {
    const game = await project();
    const view = {
      project: game.id,
      name: 'This sprint',
      layout: 'board',
      filters: { sprint: 'current', priority: 'high' },
    };
    await call('create_saved_view', view);
    await call('create_saved_view', view, true);
    await call('create_saved_view', { name: 'All dates', layout: 'calendar' });
    const scoped = await call('list_saved_views', { project: 'Game' });
    expect(scoped).toContain('This sprint');
    expect(scoped).not.toContain('All dates');
    expect(await call('list_saved_views')).toContain('All dates');
    expect(await list<SavedView>('savedViews.list')).toMatchObject([
      { projectId: null, settings: { layout: 'calendar' } },
      {
        projectId: game.id,
        settings: {
          layout: 'board',
          filters: { sprint: 'current', priority: 'high', due: 'any' },
        },
      },
    ]);
    expect(
      app.events.filter((e) => e.event === 'savedViews.changed'),
    ).toHaveLength(2);
  });

  it('shares one running timer, guards against a stale stop, and totals manual entries', async () => {
    const a = await task('Build');
    const b = await task('Ship');
    expect(await call('read_time')).toBe('No timer running.');
    await call('log_time', { task: a.key, minutes: 120 });
    await call('log_time', {
      task: a.id,
      started_at: '2025-01-01T10:00:00+01:00',
      ended_at: '2025-01-01T09:30:00Z',
    });
    await call('log_time', { task: a.key, minutes: -5 }, true);
    await call(
      'log_time',
      {
        task: a.key,
        started_at: '2025-01-01T12:00:00Z',
        ended_at: '2025-01-01T11:00:00Z',
      },
      true,
    );
    const total = await call('read_time', { task: a.key });
    expect(total).toContain('150 minutes total');
    expect(total).toContain('2025-01-01T09:00:00.000Z');
    await call('start_timer', { task: a.key });
    const first = result<{ entry: { id: string } }>(
      await app.call('timeEntries.running'),
    );
    expect(await call('start_timer', { task: a.key })).toContain(
      first.entry.id,
    );
    expect(await call('start_timer', { task: b.key })).toContain(
      `Stopped ${a.key}`,
    );
    await call('stop_timer', { id: first.entry.id }, true);
    expect(await call('read_time')).toContain(b.key);
    await call('stop_timer');
    expect(result(await app.call('timeEntries.running'))).toBeNull();
    expect(
      app.events.filter((e) => e.event === 'timeEntries.changed'),
    ).toHaveLength(5);
  });
});
