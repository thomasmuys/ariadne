import { localDay, POSITION_STEP as STEP } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { ActorOrigin, AGENT_ORIGIN, isAutomated } from './origins.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { fromMarkdown } from './markdown/parse.ts';
import { startMcp, type RunningMcp } from './mcp.ts';
import { mcpToken } from './mcp-token.ts';
import { DailyNotes } from './daily.ts';
import { TemplateService } from './templates.ts';
import { PageStore } from './pages.ts';
import { Runs } from './runs/tracker.ts';
import { pageText } from './search.ts';
import { TaskStore } from './tasks/store.ts';

const TOKEN = 'a'.repeat(43);
let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let mcp: RunningMcp;
let client: Client | undefined;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  const templates = new TemplateService(database.db, pages, tasks);
  const daily = new DailyNotes(database.db, pages, tasks, templates);
  mcp = await startMcp({
    pages,
    tasks,
    templates,
    daily,
    token: TOKEN,
    port: 0,
  });
});
afterEach(async () => {
  await client?.close();
  client = undefined;
  await mcp.close();
  pages.flushHistory();
  database.close();
});

async function connect(token = TOKEN): Promise<Client> {
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client!.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

describe('MCP server', () => {
  it('counts an agent at work while it calls, and refused calls not at all', async () => {
    await mcp.close();
    const runs = new Runs({ quietMs: 60_000 });
    mcp = await startMcp({ pages, tasks, token: TOKEN, port: 0, runs });
    await expect(connect('b'.repeat(43))).rejects.toThrow();
    client = undefined;
    expect(runs.active).toBe(false);

    await connect();
    await client!.listTools();
    expect(runs.active).toBe(true);
  });

  it('lets an agent find a page and append a section to it', async () => {
    const page = pages.create(null, 'Launch plan');
    const doc = new Y.Doc();
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('We ship on Friday.')]);
    doc.getXmlFragment('content').push([p]);
    pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc));
    const origins: unknown[] = [];
    pages.onChange((change) => {
      if (change.kind === 'update') origins.push(change.origin);
    });

    await connect();
    const { tools } = await client!.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_task_comment',
      'append_to_page',
      'create_page',
      'create_task',
      'daily_note',
      'delete_page',
      'delete_task',
      'delete_task_comment',
      'duplicate_page',
      'edit_task_comment',
      'list_pages',
      'list_task_fields',
      'list_tasks',
      'list_today',
      'list_trash',
      'list_upcoming',
      'move_page',
      'page_history',
      'page_links',
      'plan_today',
      'read_page',
      'read_task',
      'read_task_activity',
      'remove_from_today',
      'rename_page',
      'replace_in_page',
      'restore_page',
      'restore_page_version',
      'search_pages',
      'search_tasks',
      'set_page_icon',
      'update_task',
    ]);

    const found = await call('search_pages', { query: 'friday' });
    expect(found.text).toContain(`Launch plan (id: ${page.id})`);
    expect(found.text).toContain('**Friday**');

    const added = await call('append_to_page', {
      id: page.id,
      markdown: '## Risks\n\n- **Weather**',
    });
    expect(added).toEqual({
      text: 'Added 2 block(s) to “Launch plan”.',
      isError: false,
    });
    expect((await call('read_page', { id: page.id })).text).toBe(
      '# Launch plan\n\nWe ship on Friday.\n\n## Risks\n\n- **Weather**',
    );
    // The app hears about it as an agent's change.
    expect(origins).toEqual([AGENT_ORIGIN]);
  });

  it('lets an agent add a task list for a label by name, and read it back', async () => {
    await connect();
    await call('create_task', { title: 'Fix login', labels: ['Bug'] });
    const bug = tasks.findLabel('Bug')!;
    const created = await call('create_page', {
      title: 'Bugs',
      markdown: '[Open bugs](ariadne:tasks?status=open&label=bug)',
    });
    const id = /id: ([\w-]+)/.exec(created.text)![1]!;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, pages.load(id));
    const block = doc.getXmlFragment('content').get(0) as Y.XmlElement;
    expect(block.nodeName).toBe('tasksBlock');
    expect(block.getAttribute('label')).toBe(bug.id);
    expect((await call('read_page', { id })).text).toBe(
      '# Bugs\n\n[Task list](ariadne:tasks?status=open&label=Bug)',
    );

    // The same holds in a task's description.
    await call('create_task', {
      title: 'Triage',
      description: '[Task board](ariadne:tasks?layout=board&label=BUG)',
    });
    expect((await call('read_task', { task: 'T-2' })).text).toContain(
      '\n\n[Task board](ariadne:tasks?layout=board&label=Bug)',
    );

    // A label it does not know makes no block that shows every task.
    await call('append_to_page', {
      id,
      markdown: '[Task list](ariadne:tasks?label=Feature)',
    });
    expect((await call('read_page', { id })).text).toMatch(
      /label=Bug\)\n\nTask list$/,
    );
  });

  it('moves a page an agent deletes to the trash', async () => {
    const page = pages.create(null, 'Old plan');
    pages.create(page.id, 'Inside');
    await connect();
    expect(await call('delete_page', { id: page.id })).toEqual({
      text: 'Moved “Old plan” and one page inside it to the trash.',
      isError: false,
    });
    expect(pages.list()).toEqual([]);
    expect(pages.trash.list()).toEqual([
      expect.objectContaining({ id: page.id, subpages: 1 }),
    ]);
    // A page in the trash is missing for agents.
    expect(await call('read_page', { id: page.id })).toMatchObject({
      isError: true,
    });
    expect(await call('delete_page', { id: page.id })).toMatchObject({
      isError: true,
    });
  });

  it('moves a task an agent deletes to the trash, which only the user empties', async () => {
    const task = tasks.add('Old idea');
    tasks.add('Step', { parentId: task.id });
    await connect();
    expect(await call('delete_task', { task: 'T-1' })).toEqual({
      text: 'Moved T-1 “Old idea” and one task inside it to the trash.',
      isError: false,
    });
    expect(tasks.list()).toEqual([]);
    expect(tasks.trash.list()).toEqual([
      expect.objectContaining({ id: task.id, subtasks: 1 }),
    ]);
    // A task in the trash is missing for agents.
    expect(await call('read_task', { task: task.id })).toMatchObject({
      isError: true,
    });
    expect(await call('delete_task', { task: 'T-1' })).toMatchObject({
      isError: true,
    });
  });

  it('creates, renames and edits pages, and reports mistakes', async () => {
    await connect();
    const created = await call('create_page', {
      title: 'Ideas',
      markdown: 'First idea',
    });
    const id = /id: ([0-9a-f-]+)/.exec(created.text)![1]!;
    expect((await call('list_pages')).text).toBe(`- Ideas (id: ${id})`);
    await call('rename_page', { id, title: 'Better ideas' });
    await call('replace_in_page', { id, find: 'First', replace: 'Best' });
    const stored = new Y.Doc();
    Y.applyUpdate(stored, pages.load(id));
    expect(pageText(stored)).toBe('Best idea');
    expect(pages.list()[0]?.title).toBe('Better ideas');

    expect(
      await call('replace_in_page', { id, find: 'Nope', replace: 'x' }),
    ).toMatchObject({
      isError: true,
      text: expect.stringContaining('not on the page'),
    });
    expect(
      await call('read_page', { id: '00000000-0000-4000-8000-000000000000' }),
    ).toEqual({ isError: true, text: 'Page not found' });
  });

  it('reads and writes links between pages', async () => {
    const combat = pages.create(null, 'Combat');
    await connect();
    const created = await call('create_page', {
      title: 'Levels',
      markdown: `Uses [the fight rules](ariadne:page/${combat.id}).`,
    });
    const id = /id: ([0-9a-f-]+)/.exec(created.text)![1]!;
    pages.rename(combat.id, 'Combat system');

    expect((await call('read_page', { id })).text).toBe(
      `# Levels\n\nUses [Combat system](ariadne:page/${combat.id}).`,
    );
    expect((await call('page_links', { id: combat.id })).text).toBe(
      `# Combat system\n\nLinks to:\nNone.\n\nLinked from:\n- Levels (id: ${id})`,
    );
    expect((await call('page_links', { id })).text).toContain(
      `Links to:\n- Combat system (id: ${combat.id})`,
    );
  });

  it('refuses Markdown it cannot store without leaving a page behind', async () => {
    await connect();
    const result = await call('create_page', {
      title: 'Huge',
      markdown: 'a\n\n'.repeat(2001),
    });
    expect(result.isError).toBe(true);
    expect(pages.list()).toHaveLength(0);
  });

  it('lets an agent list open tasks and mark one done', async () => {
    const first = tasks.create('Write the launch post');
    const second = tasks.create('Book the venue', 'doing');
    tasks.create('Old chore', 'done');
    const changes: unknown[] = [];
    tasks.onChange((change) => changes.push([change.kind, change.origin]));

    await connect();
    expect((await call('list_tasks')).text).toBe(
      [
        `- T-1 [todo] Write the launch post (id: ${first.id})`,
        `- T-2 [doing] Book the venue (id: ${second.id})`,
      ].join('\n'),
    );
    expect((await call('list_tasks', { status: 'done' })).text).toContain(
      'T-3 [done] Old chore',
    );

    expect(await call('update_task', { task: 't-2', status: 'done' })).toEqual({
      text: 'T-2 moved to Done.',
      isError: false,
    });
    expect(tasks.get(second.id)).toMatchObject({
      status: 'done',
      position: STEP,
    });
    // The app hears about it as an agent's change.
    expect(changes).toEqual([['list', expect.any(ActorOrigin)]]);
    expect(isAutomated((changes[0] as unknown[])[1])).toBe(true);
    expect((await call('list_tasks')).text).not.toContain('T-2');
  });

  it('lets an agent set and filter by priority, due date and labels', async () => {
    await connect();
    const today = localDay();
    const created = await call('create_task', {
      title: 'Fix login',
      priority: 'high',
      due_date: today,
      labels: ['Bug', 'Auth'],
    });
    expect(created.text).toMatch(
      new RegExp(
        `^Created T-1 “Fix login” in To do, priority: high, due: ${today}, labels: Auth, Bug `,
      ),
    );
    const low = tasks.create('Tidy docs');
    const bug = tasks.findLabel('bug')!;
    expect(bug.name).toBe('Bug');

    // Existing labels are reused, whatever their case.
    expect(
      await call('update_task', {
        task: 'T-2',
        priority: 'low',
        labels: ['BUG'],
      }),
    ).toEqual({
      text: 'T-2 now has priority: low, labels: Bug.',
      isError: false,
    });
    expect(tasks.labels()).toHaveLength(2);
    expect(tasks.get(low.id).labels).toEqual([bug.id]);

    const listed = await call('list_tasks', { priority: 'high', due: 'week' });
    expect(listed.text.split('\n')).toEqual([
      `Today is ${today}.`,
      expect.stringMatching(/^- T-1 \[todo\] Fix login \{priority: high/),
    ]);
    expect((await call('list_tasks', { label: 'bug' })).text).toContain('T-2');
    expect((await call('list_tasks', { label: 'nope' })).text).toBe(
      'There is no label called “nope”.',
    );
    expect((await call('list_tasks', { priority: 'urgent' })).text).toBe(
      'No tasks match those filters.',
    );
    expect((await call('read_task', { task: 'T-1' })).text).toContain(
      `Status: To do, priority: high, due: ${today}, labels: Auth, Bug (id: `,
    );

    // Clearing everything.
    expect(
      await call('update_task', {
        task: 'T-2',
        priority: 'none',
        due_date: null,
        labels: [],
      }),
    ).toEqual({
      text: 'T-2 has no priority, due date, labels, repeat or custom fields.',
      isError: false,
    });
    expect(
      (await call('update_task', { task: 'T-2', priority: 'none' })).text,
    ).toBe('T-2 is unchanged.');
    expect(
      (await call('update_task', { task: 'T-2', due_date: '2026-02-30' }))
        .isError,
    ).toBe(true);
  });

  it('lets an agent build an epic with subtasks and finish it', async () => {
    await connect();
    const epic = await call('create_task', { title: 'Combat', kind: 'epic' });
    expect(epic.text).toMatch(/^Created epic T-1 “Combat” in To do \(id: /);
    await call('create_task', { title: 'Hit boxes', parent: 'T-1' });
    await call('create_task', { title: 'Damage', parent: 'T-1' });
    await call('create_task', { title: 'Draw boxes', parent: 'T-2' });
    expect(
      await call('create_task', { title: 'Too deep', parent: 'T-4' }),
    ).toMatchObject({
      text: 'T-4 is a subtask, and subtasks cannot have subtasks.',
      isError: true,
    });
    await call('update_task', { task: 'T-3', status: 'done' });

    const listed = (await call('list_tasks', { status: 'all' })).text;
    expect(listed).toContain(
      '- T-1 [todo, epic] Combat {tasks: 1 of 2 done} (id: ',
    );
    expect(listed).toContain(
      '- T-2 [todo] Hit boxes {parent: T-1, subtasks: 0 of 1 done} (id: ',
    );
    expect(
      (await call('list_tasks', { inside: 'T-2' })).text.split('\n'),
    ).toEqual([expect.stringMatching(/^- T-4 \[todo\] Draw boxes/)]);
    expect((await call('read_task', { task: 'T-1' })).text).toMatch(
      /^# T-1 Combat\n\nEpic, status: To do, tasks: 1 of 2 done \(id: .*\)\n\nTasks:\n- T-2 .*\n- T-3 \[done\] Damage/,
    );

    // Finishing a parent says what is still open, and can finish it too.
    expect(
      (await call('update_task', { task: 'T-2', status: 'done' })).text,
    ).toBe(
      'T-2 moved to Done and still has open tasks inside: T-4 (pass subtasks: done to finish them too).',
    );
    await call('update_task', { task: 'T-2', status: 'todo' });
    expect(
      (
        await call('update_task', {
          task: 'T-1',
          status: 'done',
          subtasks: 'done',
        })
      ).text,
    ).toBe('T-1 moved to Done with T-2, T-4.');
    expect(tasks.list().every((task) => task.status === 'done')).toBe(true);
    // Finishing what was left open inside a task already done.
    await call('update_task', { task: 'T-4', status: 'todo' });
    expect(
      (await call('update_task', { task: 'T-2', subtasks: 'done' })).text,
    ).toBe('T-2 finished T-4 inside it.');
    expect(
      tasks.get(tasks.list().find((t) => t.key === 'T-4')!.id).status,
    ).toBe('done');
    expect(
      (await call('update_task', { task: 'T-3', parent: 'T-2', kind: 'task' }))
        .text,
    ).toBe('T-3 is now inside T-2.');

    expect(
      (await call('update_task', { task: 'T-4', parent: null })).text,
    ).toBe('T-4 was taken out of T-2.');
    expect(
      (await call('update_task', { task: 'T-2', kind: 'epic' })).text,
    ).toBe('T-2 is now an epic and was taken out of T-1.');
  });

  it('reads task chips in pages and the pages that mention a task', async () => {
    await connect();
    const task = tasks.create('Ship *it*');
    const page = pages.create(null, 'Plan [v2]');
    const doc = new Y.Doc();
    doc
      .getXmlFragment('content')
      .insert(0, fromMarkdown(`Do [T-9 Old](ariadne:task/${task.id}) now.`));
    pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc));

    expect((await call('read_page', { id: page.id })).text).toBe(
      `# Plan [v2]\n\nDo [T-1 Ship \\*it\\*](ariadne:task/${task.id}) now.`,
    );
    expect((await call('read_task', { task: 'T-1' })).text).toBe(
      `# T-1 Ship *it*\n\nStatus: To do (id: ${task.id})\n\nMentioned in:\n- [Plan \\[v2\\]](ariadne:page/${page.id})`,
    );
  });

  it('creates, reads, searches and renames tasks', async () => {
    await connect();
    const created = await call('create_task', {
      title: 'Plan the offsite',
      status: 'doing',
      description: 'Pick a **date** in March.',
    });
    expect(created.text).toMatch(/^Created T-1 “Plan the offsite” in Doing/);
    const id = /id: ([0-9a-f-]+)/.exec(created.text)![1]!;
    expect((await call('read_task', { task: 'T-1' })).text).toBe(
      `# T-1 Plan the offsite\n\nStatus: Doing (id: ${id})\n\nPick a **date** in March.`,
    );

    expect((await call('search_tasks', { query: 'march' })).text).toContain(
      'T-1 [doing] Plan the offsite',
    );
    for (let i = 2; i <= 10; i += 1) tasks.create(`Filler ${i}`);
    // A key finds that task only, not T-10.
    expect((await call('search_tasks', { query: 't-01' })).text).toBe(
      `- T-1 [doing] Plan the offsite (id: ${id})`,
    );
    expect(
      (await call('search_tasks', { query: 'filler', limit: 2 })).text.split(
        '\n',
      ),
    ).toHaveLength(2);
    expect((await call('list_tasks', { status: 'all' })).text).toContain(
      'T-10 [todo] Filler 10',
    );
    for (const task of tasks.list()) {
      if (task.title.startsWith('Filler')) tasks.delete(task.id);
    }
    expect((await call('search_tasks', { query: 'march june' })).text).toBe(
      'No tasks match “march june”.',
    );

    const earlier = tasks.create('Earlier work', 'todo');
    expect(
      await call('update_task', {
        task: id,
        title: 'Plan the spring offsite',
        status: 'todo',
        index: 0,
      }),
    ).toEqual({
      text: 'T-1 renamed to “Plan the spring offsite” and moved to To do, position 1.',
      isError: false,
    });
    expect(tasks.list().map((t) => [t.id, t.status, t.position])).toEqual([
      [id, 'todo', -STEP],
      [earlier.id, 'todo', 0],
    ]);
    expect((await call('update_task', { task: 'T-1', index: 5 })).text).toBe(
      'T-1 moved to To do, position 2.',
    );
    // Already there: nothing to report as moved.
    expect((await call('update_task', { task: 'T-1', index: 1 })).text).toBe(
      'T-1 is unchanged.',
    );
    // A title stays on one line.
    await call('update_task', { task: 'T-1', title: '  Two\nlines ' });
    expect(tasks.get(id).title).toBe('Two lines');
    expect(
      (await call('update_task', { task: 'T-1', title: '   ' })).isError,
    ).toBe(true);
  });

  it('reports task mistakes without changing anything', async () => {
    await connect();
    expect(await call('read_task', { task: 'T-9' })).toEqual({
      text: 'No task T-9',
      isError: true,
    });
    expect(await call('update_task', { task: 'T-9', status: 'done' })).toEqual({
      text: 'No task T-9',
      isError: true,
    });
    tasks.create('Something');
    expect((await call('update_task', { task: 'T-1' })).isError).toBe(true);
    expect((await call('list_tasks', { status: 'done' })).text).toBe(
      'No done tasks.',
    );
    const huge = await call('create_task', {
      title: 'Huge',
      description: 'a\n\n'.repeat(2001),
    });
    expect(huge.isError).toBe(true);
    expect(tasks.list()).toHaveLength(1);
  });

  it('refuses a wrong token, browsers and other hosts', async () => {
    await expect(connect('b'.repeat(43))).rejects.toThrow();
    const post = (headers: Record<string, string>) =>
      fetch(mcp.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
    expect((await post({ origin: 'https://evil.example' })).status).toBe(403);
    // A name rebound to 127.0.0.1 still arrives with its own Host header.
    const { port } = new URL(mcp.url);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path: '/mcp',
          method: 'POST',
          headers: {
            host: `evil.example:${port}`,
            authorization: `Bearer ${TOKEN}`,
            'content-type': 'application/json',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
    expect(status).toBe(403);
    expect((await post({})).status).toBe(200);
    expect((await post({ Authorization: `bearer ${TOKEN}` })).status).toBe(200);
  });

  it('reads the token only once the port is taken', async () => {
    await mcp.close();
    let read = 0;
    mcp = await startMcp({
      pages,
      tasks,
      token: () => {
        read += 1;
        return TOKEN;
      },
      port: 0,
    });
    expect(read).toBe(1);
    await connect();
    expect((await call('list_pages')).isError).toBe(false);

    await expect(
      startMcp({
        pages,
        tasks,
        token: () => {
          throw new Error('no token');
        },
        port: 0,
      }),
    ).rejects.toThrow('no token');
  });

  it('keeps one private token across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-mcp-'));
    try {
      const file = join(dir, 'mcp-token');
      const first = mcpToken(file);
      expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(mcpToken(file)).toBe(first);
      expect(readFileSync(file, 'utf8').trim()).toBe(first);
      if (process.platform !== 'win32') {
        expect(statSync(file).mode & 0o777).toBe(0o600);
      }
      if (process.platform !== 'win32') {
        // A copied file that others could read is made private again.
        chmodSync(file, 0o644);
        expect(mcpToken(file)).toBe(first);
        expect(statSync(file).mode & 0o777).toBe(0o600);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('organising pages over MCP', () => {
  it('moves before or after a sibling, including across parents, and rejects conflicting positions', async () => {
    await connect();
    const parent = pages.create(null, 'Project');
    const a = pages.create(parent.id, 'A');
    const b = pages.create(parent.id, 'B');
    const c = pages.create(parent.id, 'C');
    const children = () =>
      pages
        .list()
        .filter((p) => p.parentId === parent.id)
        .map((p) => p.title);
    await call('move_page', { id: a.id, after_id: b.id });
    expect(children()).toEqual(['B', 'A', 'C']);
    await call('move_page', {
      id: c.id,
      parent_id: parent.id,
      before_id: b.id,
    });
    expect(children()).toEqual(['C', 'B', 'A']);
    for (const args of [
      { before_id: b.id, after_id: c.id },
      { index: 1, after_id: c.id },
      { after_id: a.id },
      { before_id: crypto.randomUUID() },
      { parent_id: b.id, before_id: c.id },
    ])
      expect((await call('move_page', { id: a.id, ...args })).isError).toBe(
        true,
      );
    expect(children()).toEqual(['C', 'B', 'A']);
    await call('move_page', { id: b.id, before_id: parent.id });
    expect(
      pages
        .list()
        .filter((p) => !p.parentId)
        .map((p) => p.title),
    ).toEqual(['B', 'Project']);
    await call('move_page', { id: b.id, parent_id: parent.id, index: 0 });
    expect(children()).toEqual(['B', 'C', 'A']);
    await call('move_page', { id: b.id, project: null });
    expect(children()).toEqual(['C', 'A']);
  });

  it('lists only trash entries, in batches, and restores a branch and its history', async () => {
    await connect();
    expect((await call('list_trash')).text).toMatch(/empty/);
    const parent = pages.create(null, 'Project');
    const root = pages.create(parent.id, 'Outline');
    const child = pages.create(root.id, 'Details');
    await call('append_to_page', { id: child.id, markdown: 'Keep me' });
    pages.flushHistory();
    pages.delete(pages.create(null, 'Other').id);
    pages.delete(root.id);
    const first = await call('list_trash', { limit: 1 });
    expect(first.text).toContain('offset 1');
    const second = await call('list_trash', { offset: 1 });
    expect(first.text + second.text).toContain(`Outline (id: ${root.id}`);
    expect(first.text + second.text).toContain('subpages: 1');
    expect(first.text + second.text).not.toContain(child.id);
    expect((await call('restore_page', { id: child.id })).isError).toBe(true);
    expect((await call('restore_page', { id: root.id })).text).toContain(
      'inside “Project”',
    );
    expect((await call('read_page', { id: child.id })).text).toContain(
      'Keep me',
    );
    expect(pages.history(child.id)).toHaveLength(1);
    expect((await call('restore_page', { id: root.id })).isError).toBe(true);
  });

  it('reads and restores only versions of the given live page and keeps pending edits first', async () => {
    await connect();
    const { id } = pages.create(null, 'Notes');
    expect((await call('page_history', { id })).text).toMatch(
      /No saved versions/,
    );
    await call('append_to_page', { id, markdown: '**First**' });
    const original = pages.keepVersion(id)!;
    await call('append_to_page', { id, markdown: 'Second' });
    const history = await call('page_history', { id });
    expect(history.text).toContain(`Version ${original.id}`);
    expect(history.text).toContain(original.createdAt);
    expect(history.text).toContain('agent');
    const version = { id, version_id: original.id };
    const old = await call('page_history', version);
    expect(old.text).toContain('**First**');
    expect(old.text).not.toContain('Second');
    const other = pages.create(null, 'Another');
    for (const name of ['page_history', 'restore_page_version']) {
      expect((await call(name, { ...version, id: other.id })).isError).toBe(
        true,
      );
    }
    pages.delete(id);
    expect((await call('restore_page_version', version)).isError).toBe(true);
    pages.trash.untrash(id);
    const restoredAnswer = await call('restore_page_version', version);
    expect(restoredAnswer.isError).toBe(false);
    expect(restoredAnswer.text).toContain('“Notes”');
    expect(restoredAnswer.text).toMatch(/\d+ characters/);
    expect((await call('read_page', { id })).text).not.toContain('Second');
    const [restored, previous] = pages.history(id);
    expect(restored?.restoredFrom).toBe(original.createdAt);
    expect(
      (await call('page_history', { id, version_id: previous!.id })).text,
    ).toContain('Second');
  });

  it('refuses a top-level sibling when the move names another project, and templates under a database', async () => {
    await connect();
    const a = pages.create(null, 'A');
    const b = pages.create(null, 'B');
    const nested = pages.create(b.id, 'Nested');
    expect(
      (
        await call('move_page', {
          id: a.id,
          before_id: nested.id,
          project: null,
        })
      ).isError,
    ).toBe(true);
    const table = pages.create(null, 'Table');
    pages.setDatabase(table.id, true);
    const made = await call('create_page', {
      template: 'bug-report',
      parent_id: table.id,
    });
    expect(made.isError).toBe(true);
    expect(made.text).toContain('not database rows');
    expect(pages.list().filter((p) => p.parentId === table.id)).toEqual([]);
  });

  it('opens the same local daily note on repeat and validates dates', async () => {
    await connect();
    expect((await call('daily_note', { date: '2026-02-29' })).isError).toBe(
      true,
    );
    expect(pages.list()).toEqual([]);
    const today = await call('daily_note');
    const again = await call('daily_note', { date: localDay() });
    const note = pages.list().find((p) => p.parentId)!;
    expect(today.text).toContain(note.id);
    expect(pages.keepVersion(note.id)?.author).toBe('agent');
    expect(again.text).toContain(note.id);
    expect(pages.list()).toHaveLength(2);
    expect((await call('daily_note', { date: '2026-12-09' })).text).toContain(
      'Wednesday 9 December 2026',
    );
  });

  it('uses starters and marked pages, preserves icons and refuses ambiguous or conflicting input', async () => {
    await connect();
    const source = pages.create(null, 'Trip');
    await call('append_to_page', { id: source.id, markdown: '## Route' });
    expect((await call('create_page', { template: source.id })).isError).toBe(
      true,
    );
    pages.setTemplate(source.id, true);
    await call('set_page_icon', { id: source.id, icon: ' 🏕️ ' });
    expect((await call('list_pages')).text).toContain('template, icon: 🏕️');
    expect(
      (
        await call('create_page', {
          template: 'trip',
          title: 'Hike',
          parent_id: source.id,
        })
      ).isError,
    ).toBe(false);
    const hike = pages.list().find((p) => p.title === 'Hike')!;
    expect(hike).toMatchObject({
      parentId: source.id,
      icon: '🏕️',
      isTemplate: false,
    });
    expect((await call('read_page', { id: hike.id })).text).toContain(
      '## Route',
    );
    await call('set_page_icon', { id: hike.id, icon: '' });
    expect(pages.list().find((p) => p.id === hike.id)?.icon).toBe('');
    pages.setTemplate(pages.create(null, 'Trip').id, true);
    expect((await call('create_page', { template: 'Trip' })).isError).toBe(
      true,
    );
    expect(
      (await call('create_page', { template: source.id, markdown: 'Extra' }))
        .isError,
    ).toBe(true);
    expect(pages.list()).toHaveLength(3);
    expect((await call('create_page', { template: source.id })).isError).toBe(
      false,
    );
    expect(
      (await call('create_page', { template: 'bug-report' })).text,
    ).toContain('Bug report');
    expect(tasks.list()).toHaveLength(2);
  });
});
