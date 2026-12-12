import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { Databases } from '../databases/databases.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import { commentPassages, CommentStore } from '../comments.ts';
import { FileStore } from '../files/store.ts';
import { AI_ORIGIN } from '../origins.ts';
import {
  Undo,
  recordChanges,
  recordedTools,
  reverseUpdate,
  type NewChange,
} from './changes.ts';
import { offered, ToolGate, TOOLS } from './tools.ts';
import { undoChange } from './undo.ts';
import { POSITION_STEP as STEP } from '@ariadne/contracts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let artifacts: ArtifactStore;
let comments: CommentStore;
let files: FileStore;
let recorded: NewChange[];
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  artifacts = new ArtifactStore(database.db);
  comments = new CommentStore(database.db);
  files = new FileStore(database.db);
  recorded = [];
  const server = workspaceServer({
    actor: { kind: 'assistant' },
    projects: new ProjectStore(database.db, pages, tasks),
    pages,
    tasks,
    artifacts,
    comments,
    files: (id) => files.info(id),
    around: recordChanges({ pages, tasks, artifacts, comments }, (change) =>
      recorded.push(change),
    ),
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  pages.flushHistory();
  database.close();
});

const call = (name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });

/** Takes back the last recorded change. */
function undoLast(): void {
  const change = recorded.at(-1)!;
  // Changes to pages, tasks, artifacts and comments undo at once.
  void undoChange(
    { db: database.db, pages, tasks, artifacts, comments },
    {
      targetId: change.ref.id,
      undo: Undo.parse(JSON.parse(JSON.stringify(change.undo))),
    },
  );
}

/** The passages comment threads mark on a page, by thread id. */
function passages(id: string): Map<string, string> {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  return commentPassages(doc);
}

function pageText(id: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  return doc.getXmlFragment('content').toString();
}

describe('recordChanges and undoChange', () => {
  it('duplicates a whole page and moves it via MCP, with one undo each', async () => {
    const root = pages.create(null, 'Plan');
    const child = pages.create(root.id, 'Notes');
    const target = pages.create(null, 'Archive');
    expect(
      (await call('move_page', { id: root.id, parent_id: child.id })).isError,
    ).toBe(true);
    expect(recorded).toEqual([]);
    await call('duplicate_page', { id: root.id });
    expect(recorded).toHaveLength(1);
    const copy = recorded[0]!.ref.id;
    expect(pages.list().find((p) => p.parentId === copy)?.title).toBe('Notes');
    await call('move_page', { id: copy, parent_id: target.id });
    expect(pages.list().find((p) => p.id === copy)?.parentId).toBe(target.id);
    expect(recorded).toHaveLength(2);
    undoLast();
    expect(
      pages
        .list()
        .filter((p) => !p.parentId)
        .map((p) => p.id),
    ).toEqual([root.id, copy, target.id]);
    recorded.pop();
    undoLast();
    expect(
      pages
        .list()
        .map((p) => p.id)
        .sort(),
    ).toEqual([root.id, child.id, target.id].sort());
  });

  it('does not trash a page added to a copy after the assistant made it', async () => {
    const page = pages.create(null, 'Plan');
    await call('duplicate_page', { id: page.id });
    const copy = recorded[0]!.ref.id;
    const added = pages.create(copy, 'Keep');
    expect(undoLast).toThrow(/subpages have changed/);
    expect(pages.list()).toContainEqual(added);
  });

  it('moves a page the chat created to the trash', async () => {
    await call('create_page', { title: 'Week plan', markdown: 'Monday' });
    const page = pages.list()[0]!;
    expect(recorded).toEqual([
      {
        ref: { kind: 'page', id: page.id, title: 'Week plan' },
        summary: 'Created',
        undo: { kind: 'page-created' },
      },
    ]);
    undoLast();
    expect(pages.list()).toEqual([]);
    expect(pages.trash.list().map((p) => p.id)).toEqual([page.id]);
    // Already in the trash: nothing more to do.
    undoLast();
  });

  it('puts back text the chat replaced, with its formatting', async () => {
    const page = pages.create(null, 'Notes');
    await call('append_to_page', { id: page.id, markdown: 'Ship **Friday**' });
    await call('replace_in_page', {
      id: page.id,
      find: 'Friday',
      replace: 'Monday',
    });
    expect(recorded.map((c) => c.summary)).toEqual(['Added to', 'Edited']);
    expect(pageText(page.id)).toContain('Monday');
    undoLast();
    expect(pageText(page.id)).toBe(
      '<paragraph>Ship <bold>Friday</bold></paragraph>',
    );
  });

  it('places a file the chat read in a page, and takes it off again', async () => {
    const pdf = files.store(new TextEncoder().encode('%PDF-1.7 report'));
    const source = pages.create(null, 'Inbox');
    const block = new Y.XmlElement('file');
    block.setAttribute('src', `ariadne-file://files/${pdf.id}`);
    block.setAttribute('name', 'Q3 report.pdf');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, pages.load(source.id));
    doc.getXmlFragment('content').insert(0, [block]);
    pages.applyUpdate(source.id, Y.encodeStateAsUpdate(doc));

    const read = (await call('read_page', { id: source.id })) as {
      content: { text: string }[];
    };
    const link = read.content[0]!.text.split('\n').at(-1)!;
    expect(link).toBe(`[Q3 report.pdf](ariadne-file://files/${pdf.id})`);

    const page = pages.create(null, 'Notes');
    await call('append_to_page', { id: page.id, markdown: `Intro\n\n${link}` });
    expect(recorded.map((c) => c.summary)).toEqual(['Added to']);
    expect(pageText(page.id)).toBe(
      `<paragraph>Intro</paragraph><file name="Q3 report.pdf" size="${pdf.size}" src="ariadne-file://files/${pdf.id}" type="application/pdf"></file>`,
    );
    undoLast();
    expect(pageText(page.id)).toBe('');
  });

  it('places a stored file in a task description', async () => {
    const pdf = files.store(new TextEncoder().encode('%PDF-1.7 spec'));
    const link = `[Spec.pdf](ariadne-file://files/${pdf.id})`;
    await call('create_task', { title: 'Review', description: link });
    const read = (await call('read_task', { task: 'T-1' })) as {
      content: { text: string }[];
    };
    expect(read.content[0]!.text).toContain(`\n\n${link}`);
  });

  it('gives a renamed page its old title back', async () => {
    const page = pages.create(null, 'Draft');
    await call('rename_page', { id: page.id, title: 'Final' });
    expect(recorded).toEqual([
      {
        ref: { kind: 'page', id: page.id, title: 'Final' },
        summary: 'Renamed “Draft” to',
        undo: { kind: 'page-renamed', title: 'Draft', renamed: 'Final' },
      },
    ]);
    undoLast();
    expect(pages.list()[0]!.title).toBe('Draft');
  });

  it('keeps a title the user gave after the chat renamed it', async () => {
    const page = pages.create(null, 'Draft');
    await call('rename_page', { id: page.id, title: 'Final' });
    pages.rename(page.id, 'Mine');
    undoLast();
    expect(pages.list()[0]!.title).toBe('Mine');
  });

  it('deletes a task the chat created', async () => {
    await call('create_task', { title: 'Book flights' });
    const task = tasks.list()[0]!;
    expect(recorded[0]).toMatchObject({
      undo: { kind: 'task-created' },
      ref: { kind: 'task', id: task.id, title: `${task.key} Book flights` },
    });
    undoLast();
    expect(tasks.list()).toEqual([]);
  });

  it('puts back only what an update changed, subtasks finished along too', async () => {
    const epic = tasks.add('Launch', { kind: 'epic' });
    const first = tasks.add('Trailer', { parentId: epic.id });
    const second = tasks.add('Press kit', { parentId: epic.id });
    await call('update_task', {
      task: epic.key,
      title: 'Launch v1',
      status: 'done',
      subtasks: 'done',
    });
    expect(tasks.list().map((t) => t.status)).toEqual(['done', 'done', 'done']);
    expect(recorded).toEqual([
      {
        ref: { kind: 'task', id: epic.id, title: `${epic.key} Launch v1` },
        summary: 'Changed status and title of',
        undo: {
          kind: 'task-updated',
          tasks: [
            {
              id: epic.id,
              before: { title: 'Launch', status: 'todo', position: 0 },
              after: { title: 'Launch v1', status: 'done', position: 0 },
              index: 0,
            },
            {
              id: first.id,
              before: { status: 'todo', position: STEP },
              after: { status: 'done', position: STEP },
              index: 1,
            },
            {
              id: second.id,
              before: { status: 'todo', position: 2 * STEP },
              after: { status: 'done', position: 2 * STEP },
              index: 2,
            },
          ],
        },
      },
    ]);
    // The user sets a priority afterwards; undo leaves it.
    tasks.setFields(epic.id, { priority: 'high' });
    undoLast();
    expect(
      tasks.list().map((t) => [t.title, t.status, t.position, t.priority]),
    ).toEqual([
      ['Launch', 'todo', 0, 'high'],
      ['Trailer', 'todo', STEP, 'none'],
      ['Press kit', 'todo', 2 * STEP, 'none'],
    ]);
  });

  it('puts subtasks finished along back above the task they sit in', async () => {
    const task = tasks.add('Trailer');
    const sub = tasks.add('Storyboard', { parentId: task.id });
    tasks.move(sub.id, { status: 'todo', index: 0 });
    tasks.add('Unrelated');
    const order = () => tasks.list().map((t) => [t.title, t.status]);
    const start = order();
    await call('update_task', {
      task: task.key.toLowerCase(),
      status: 'done',
      subtasks: 'done',
    });
    expect(recorded).toHaveLength(1);
    undoLast();
    expect(order()).toEqual(start);
  });

  it('takes a task back out of a parent in another project', async () => {
    const project = new ProjectStore(database.db, pages, tasks).create(
      'Alpha',
      '',
      [],
    );
    const parent = tasks.add('In Alpha', { projectId: project.id });
    const loose = tasks.add('Loose');
    await call('update_task', { task: loose.key, parent: parent.key });
    expect(tasks.get(loose.id).projectId).toBe(project.id);
    undoLast();
    expect(tasks.get(loose.id)).toMatchObject({
      parentId: null,
      projectId: null,
    });
  });

  it('takes back blocking links the chat set, on both sides', async () => {
    const inventory = tasks.add('Inventory');
    const saves = tasks.add('Save system');
    const menu = tasks.add('Menu');
    await call('update_task', {
      task: inventory.key,
      blocks: [saves.key, menu.key],
    });
    expect(tasks.get(saves.id).blockedBy).toEqual([inventory.id]);
    expect(recorded.at(-1)?.summary).toBe('Changed the tasks blocked by');
    undoLast();
    expect(tasks.list().map((t) => t.blockedBy)).toEqual([[], [], []]);
  });

  it('takes back what the chat put in or took out of Today', async () => {
    const a = tasks.add('A');
    const b = tasks.add('B');
    tasks.today.plan([b.id], { day: '2026-12-10' });
    await call('plan_today', { tasks: [a.key, b.key] });
    expect(recorded.at(-1)).toMatchObject({
      ref: { kind: 'task', id: a.id },
      summary: 'Put in Today (and 1 more)',
    });
    undoLast();
    expect(tasks.get(a.id).today).toBeNull();
    expect(tasks.get(b.id).today).toEqual({ day: '2026-12-10', position: 0 });
    await call('remove_from_today', { tasks: [b.key] });
    expect(recorded.at(-1)?.summary).toBe('Took out of Today');
    undoLast();
    expect(tasks.get(b.id).today).toEqual({ day: '2026-12-10', position: 0 });
  });

  it('takes back a link the chat turned round', async () => {
    const a = tasks.add('A');
    const b = tasks.add('B');
    tasks.setBlock({ blockerId: b.id, blockedId: a.id }, true);
    await call('update_task', { task: a.key, blocked_by: [], blocks: [b.key] });
    expect(tasks.get(b.id).blockedBy).toEqual([a.id]);
    undoLast();
    expect(tasks.get(a.id).blockedBy).toEqual([b.id]);
    expect(tasks.get(b.id).blockedBy).toEqual([]);
  });

  it('takes back a repeating task the chat finished, and its copy', async () => {
    // A Thursday, so the copy is due a week later.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 10, 15));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const playtest = tasks.add('Playtest', {
      dueDate: '2026-12-10',
      repeat: { rule: 'weekly', days: ['thu'], from: 'due' },
    });
    const done = await call('update_task', {
      task: playtest.key,
      status: 'done',
    });
    expect(JSON.stringify(done.content)).toContain(
      'moved to Done and left its next copy T-2 due 2026-12-17',
    );
    expect(tasks.list()).toHaveLength(2);
    expect(recorded.at(-1)?.summary).toBe('Changed status of');
    undoLast();
    expect(tasks.list()).toEqual([
      expect.objectContaining({
        id: playtest.id,
        status: 'todo',
        repeat: { rule: 'weekly', days: ['thu'], from: 'due' },
      }),
    ]);
  });

  it('keeps a copy the user changed since', async () => {
    const playtest = tasks.add('Playtest', {
      repeat: { rule: 'daily', from: 'due' },
    });
    await call('update_task', { task: playtest.key, status: 'done' });
    const copy = tasks.list().find((t) => t.id !== playtest.id)!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    tasks.rename(copy.id, 'Playtest with sound');
    undoLast();
    expect(tasks.list().map((t) => [t.title, t.status])).toEqual([
      ['Playtest', 'todo'],
      ['Playtest with sound', 'todo'],
    ]);
  });

  it('sets and stops a repeat for the chat', async () => {
    const created = await call('create_task', {
      title: 'Back up',
      repeat: { rule: 'weekly', days: ['mon'], from: 'due' },
    });
    expect(JSON.stringify(created.content)).toContain('repeats: weekly on Mon');
    const chore = tasks.add('Water plants');
    const set = await call('update_task', {
      task: chore.key,
      repeat: { rule: 'everyDays', days: 3, from: 'done' },
    });
    expect(JSON.stringify(set.content)).toContain(
      'repeats: every 3 days from when done',
    );
    await call('update_task', { task: chore.key, repeat: null });
    expect(tasks.get(chore.id).repeat).toBeNull();
    undoLast();
    expect(tasks.get(chore.id).repeat).toEqual({
      rule: 'everyDays',
      days: 3,
      from: 'done',
    });
  });

  it('leaves what the user changed again since', async () => {
    const task = tasks.add('Book flights');
    await call('update_task', {
      task: task.key,
      title: 'Book trains',
      priority: 'high',
      status: 'doing',
    });
    tasks.setFields(task.id, { priority: 'low' });
    tasks.move(task.id, { status: 'done' });
    undoLast();
    expect(tasks.get(task.id)).toMatchObject({
      title: 'Book flights',
      priority: 'low',
      status: 'done',
    });
  });

  it('records nothing for a call that fails or changes nothing', async () => {
    const page = pages.create(null, 'Notes');
    const untitled = pages.create(null, '');
    await call('rename_page', { id: untitled.id, title: '' });
    await call('replace_in_page', { id: page.id, find: 'gone', replace: 'x' });
    await call('rename_page', { id: page.id, title: 'Notes' });
    await call('update_task', { task: 'T-99', title: 'x' });
    await call('read_page', { id: page.id });
    expect(recorded).toEqual([]);
  });

  it('says why a change cannot be undone any more', async () => {
    const page = pages.create(null, 'Draft');
    await call('rename_page', { id: page.id, title: 'Final' });
    pages.delete(page.id);
    expect(() => undoLast()).toThrow(/Could not undo that: Page not found\./);
  });

  it('deletes an artifact the chat made', async () => {
    await call('create_artifact', { title: 'Damage', html: '<p>1</p>' });
    const made = artifacts.list()[0]!;
    expect(recorded).toEqual([
      {
        ref: { kind: 'artifact', id: made.id, title: 'Damage' },
        summary: 'Made',
        undo: { kind: 'artifact-created' },
      },
    ]);
    undoLast();
    expect(artifacts.list()).toEqual([]);
  });

  it('puts back what an artifact update changed, unless it changed again', async () => {
    const made = artifacts.create({ title: 'Damage', html: '<p>v1</p>' });
    await call('update_artifact', {
      id: made.id,
      title: 'Damage calc',
      html: '<p>v2</p>',
    });
    expect(recorded.at(-1)?.summary).toBe('Changed');
    // The user's own change since stays; the HTML still goes back.
    artifacts.update(made.id, { title: 'Mine' });
    artifacts.setNetwork(made.id, true);
    undoLast();
    // Older code is new code to the user: offline again.
    expect(artifacts.get(made.id)).toMatchObject({
      title: 'Mine',
      html: '<p>v1</p>',
      network: false,
    });
  });

  it('records no artifact update that changed nothing', async () => {
    const made = artifacts.create({ title: 'Same', html: '<p>x</p>' });
    await call('update_artifact', { id: made.id, html: '<p>x</p>' });
    await call('update_artifact', {
      id: '00000000-0000-4000-8000-000000000009',
      html: '<p>y</p>',
    });
    expect(recorded).toEqual([]);
  });

  it('takes a comment the chat added off the page', async () => {
    const page = pages.create(null, 'Essay');
    await call('append_to_page', { id: page.id, markdown: 'A weak start.' });
    await call('add_comment', {
      page_id: page.id,
      quote: 'weak start',
      body: 'Open with the question instead.',
    });
    const [thread] = comments.list(page.id);
    expect(recorded.at(-1)).toEqual({
      ref: { kind: 'page', id: page.id, title: 'Essay' },
      summary: 'Commented on “weak start” in',
      undo: { kind: 'comment-added', threadId: thread!.id },
    });
    expect(passages(page.id)).toEqual(new Map([[thread!.id, 'weak start']]));
    undoLast();
    expect(comments.list(page.id)).toEqual([]);
    expect(passages(page.id)).toEqual(new Map());
    expect(pageText(page.id)).toBe('<paragraph>A weak start.</paragraph>');
    // Already gone: nothing more to do.
    undoLast();
  });

  it('keeps a comment thread someone answered since', async () => {
    const page = pages.create(null, 'Essay');
    await call('append_to_page', { id: page.id, markdown: 'A weak start.' });
    await call('add_comment', {
      page_id: page.id,
      quote: 'weak start',
      body: 'Open with the question instead.',
    });
    const [thread] = comments.list(page.id);
    comments.reply(thread!.id, 'Good point.', AI_ORIGIN);
    expect(undoLast).toThrow(
      'Could not undo that: someone wrote in that thread since. Resolve it on the page instead.',
    );
    expect(comments.list(page.id)[0]!.comments).toHaveLength(2);
  });

  it('deletes a reply the chat wrote, closing the thread it reopened', async () => {
    const page = pages.create(null, 'Essay');
    await call('append_to_page', { id: page.id, markdown: 'A weak start.' });
    await call('add_comment', {
      page_id: page.id,
      quote: 'weak start',
      body: 'Is this clear?',
    });
    const [thread] = comments.list(page.id);
    comments.resolve(thread!.id, true);
    await call('reply_to_comment', { thread_id: thread!.id, body: 'Done.' });
    const reply = comments.thread(thread!.id).comments[1]!;
    expect(recorded.at(-1)).toEqual({
      ref: { kind: 'page', id: page.id, title: 'Essay' },
      summary: 'Replied “Done.” to a comment in',
      undo: {
        kind: 'comment-replied',
        threadId: thread!.id,
        commentId: reply.id,
        reopened: true,
      },
    });
    expect(comments.thread(thread!.id).resolvedAt).toBeNull();
    undoLast();
    const after = comments.thread(thread!.id);
    expect(after.comments.map((c) => c.body)).toEqual(['Is this clear?']);
    expect(after.resolvedAt).not.toBeNull();
  });

  it("keeps a reply someone answered, and undoes the chat's own in turn", async () => {
    const page = pages.create(null, 'Essay');
    await call('append_to_page', { id: page.id, markdown: 'A weak start.' });
    await call('add_comment', {
      page_id: page.id,
      quote: 'weak start',
      body: 'Is this clear?',
    });
    const added = recorded.at(-1)!;
    const [thread] = comments.list(page.id);
    await call('reply_to_comment', { thread_id: thread!.id, body: 'Done.' });
    const replied = recorded.at(-1)!;
    const undo = (change: NewChange) =>
      undoChange(
        { db: database.db, pages, tasks, artifacts, comments },
        { targetId: change.ref.id, undo: change.undo },
      );
    // The thread has the chat's reply after it: that goes first.
    expect(() => undo(added)).toThrow(/someone wrote in that thread since/);
    const user = comments.reply(thread!.id, 'Not quite.').comments.at(-1)!;
    expect(() => undo(replied)).toThrow(/someone wrote in that thread since/);
    comments.delete(user.id);
    void undo(replied);
    void undo(added);
    expect(comments.list(page.id)).toEqual([]);
  });

  it('records no comment that fails', async () => {
    const page = pages.create(null, 'Essay');
    await call('add_comment', {
      page_id: page.id,
      quote: 'not there',
      body: 'Hm.',
    });
    await call('reply_to_comment', {
      thread_id: crypto.randomUUID(),
      body: 'Hm.',
    });
    expect(recorded).toEqual([]);
  });

  it('deletes a comment the chat wrote on a task', async () => {
    const task = tasks.create('Fix the jump');
    await call('add_task_comment', {
      task: 'T-1',
      body: 'Looks like a physics bug in the ladder code.',
    });
    await call('add_task_comment', { task: 'T-9', body: 'No such task.' });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      ref: { kind: 'task', id: task.id, title: 'T-1 Fix the jump' },
      summary: 'Commented “Looks like a physics bug in the ladder …” on',
      undo: { kind: 'task-comment-added' },
    });
    undoLast();
    const [entry] = tasks.activity.list(task.id).entries;
    expect(entry?.comment?.deletedAt).not.toBeNull();
    // Already deleted is as good as undone.
    expect(() => undoLast()).not.toThrow();
  });

  it('records every tool the chat may write with', () => {
    expect(recordedTools().sort()).toEqual(Object.keys(TOOLS.write).sort());
  });

  it('finds no reverse for an edit that changed nothing', () => {
    const doc = new Y.Doc();
    doc.getXmlFragment('content').insert(0, [new Y.XmlElement('paragraph')]);
    const state = Y.encodeStateAsUpdate(doc);
    expect(reverseUpdate(state, state)).toBeUndefined();
  });
});

describe('planning in the assistant', () => {
  it('offers the planning tools, counts writes and keeps deletes off the server', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name);
    const gate = new ToolGate();
    for (const name of [
      'list_task_fields',
      'list_sprints',
      'read_time',
      'list_saved_views',
      'list_labels',
      'create_label',
      'update_label',
      'create_sprint',
      'update_sprint',
      'close_sprint',
      'create_task_field',
      'update_task_field',
      'start_timer',
      'stop_timer',
      'log_time',
      'create_saved_view',
    ]) {
      expect(names).toContain(name);
      expect(offered(name)).toBe(true);
    }
    for (const name of ['delete_sprint', 'delete_label', 'delete_task_field']) {
      expect(names).not.toContain(name);
      expect(offered(name)).toBe(false);
      expect(gate.refusal(name, {})).toBeDefined();
    }
    for (let i = 0; i < 5; i++)
      expect(gate.refusal('log_time', {})).toBeUndefined();
    expect(gate.refusal('create_label', {})).toContain('most changes');
    expect(gate.refusal('read_time', {})).toBeUndefined();
  });

  it('undoes a label edit and a saved view but protects later changes', async () => {
    await call('create_label', { name: 'Bug', color: 'red' });
    const label = tasks.labels()[0]!;
    await call('create_label', { name: 'Bug' });
    expect(recorded).toHaveLength(1);
    await call('update_label', { id: label.id, name: 'Fix' });
    undoLast();
    expect(tasks.labels()).toEqual([label]);
    recorded.pop();
    tasks.updateLabel(label.id, { color: 'teal' });
    expect(undoLast).toThrow(/changed since/);
    await call('create_saved_view', { name: 'Now', layout: 'board' });
    expect(tasks.views.list()).toHaveLength(1);
    undoLast();
    expect(tasks.views.list()).toEqual([]);
  });

  it('undoes sprint membership and closure, leaving a later move alone', async () => {
    const a = tasks.create('Build');
    const b = tasks.create('Ship');
    const dates = { start_date: '2026-03-01', end_date: '2026-03-10' };
    await call('create_sprint', { name: 'A', ...dates, tasks: [a.key] });
    const id = tasks.sprints.list()[0]!.id;
    const later = tasks.sprints.create({
      name: 'B',
      startDate: '2026-03-11',
      endDate: '2026-03-20',
    });
    await call('update_sprint', { id, tasks: [b.key] });
    expect(tasks.get(b.id).sprintId).toBe(id);
    await call('close_sprint', { id });
    expect(tasks.get(a.id).sprintId).toBeNull();
    tasks.setFields(b.id, { sprintId: later.id });
    undoLast();
    expect(tasks.get(a.id).sprintId).toBe(id);
    expect(tasks.get(b.id).sprintId).toBe(later.id);
    expect(tasks.sprints.list()[0]!.closedAt).toBeNull();
    recorded.pop();
    undoLast();
    expect(tasks.get(b.id).sprintId).toBe(later.id);
    recorded.pop();
    undoLast();
    expect(tasks.sprints.list()).toEqual([later]);
    expect(tasks.get(a.id).sprintId).toBeNull();
  });

  it('keeps task property colours across a choice rename and undo', async () => {
    const project = new ProjectStore(database.db, pages, tasks).create('Game');
    const databases = new Databases(database.db, pages, tasks);
    databases.rows.addProperty(project.id, {
      name: 'Platform',
      type: 'select',
      choices: ['Mac'],
    });
    const options = () =>
      databases.propertiesOf(project.id)[0]!.options.choices!;
    const original = options()[0]!;
    expect(original.color).toBeDefined();
    await call('update_task_field', {
      id: tasks.fields.list()[0]!.id,
      choices: [{ id: original.id, name: 'MacOS' }],
    });
    expect(options()).toEqual([{ ...original, name: 'MacOS' }]);
    undoLast();
    expect(options()).toEqual([original]);
  });

  it('restores deleted choices and their values without replacing a later choice', async () => {
    const project = new ProjectStore(database.db, pages, tasks).create('Game');
    await call('create_task_field', {
      project: 'Game',
      name: 'Platform',
      type: 'choice',
      choices: ['Mac', 'PC'],
    });
    const old = tasks.fields.list()[0]!;
    const [mac, pc] = old.choices;
    const add = (name: string) => {
      const task = tasks.add(name, { projectId: project.id });
      return tasks.setFields(task.id, { fieldValues: { [old.id]: mac!.id } });
    };
    const a = add('Build'),
      b = add('Ship');
    await call('update_task_field', {
      id: old.id,
      name: 'Target',
      choices: [{ name: 'PC' }],
    });
    expect(tasks.get(a.id).fieldValues).toEqual({});
    tasks.setFields(b.id, { fieldValues: { [old.id]: pc!.id } });
    undoLast();
    expect(tasks.fields.list()).toEqual([old]);
    expect(tasks.get(a.id).fieldValues).toEqual(a.fieldValues);
    expect(tasks.get(b.id).fieldValues).toEqual({ [old.id]: pc!.id });
    recorded.pop();
    expect(undoLast).toThrow(/in use/);
  });

  it('undoes a log, a timer switch and a stop without replacing a newer timer', async () => {
    const a = tasks.create('Build');
    const b = tasks.create('Ship');
    await call('log_time', { task: a.key, minutes: 120 });
    expect(tasks.time.list(a.id)).toHaveLength(1);
    undoLast();
    expect(tasks.time.list(a.id)).toEqual([]);
    const original = tasks.time.start(a.id);
    await call('start_timer', { task: b.key });
    await call('start_timer', { task: b.key });
    expect(recorded).toHaveLength(2);
    undoLast();
    expect(tasks.time.running()?.entry).toEqual(original);
    expect(tasks.time.list(b.id)).toEqual([]);
    await call('stop_timer', {});
    expect(tasks.time.running()).toBeNull();
    const newer = tasks.time.start(b.id);
    expect(undoLast).toThrow(/Another timer/);
    expect(tasks.time.running()?.entry).toEqual(newer);
    tasks.time.stop(newer.id);
    undoLast();
    expect(tasks.time.running()?.entry).toEqual(original);
  });
});
