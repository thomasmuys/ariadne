import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import {
  recordChanges,
  recordedTools,
  reverseUpdate,
  type NewChange,
} from './changes.ts';
import { TOOLS } from './tools.ts';
import { undoChange } from './undo.ts';

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let artifacts: ArtifactStore;
let recorded: NewChange[];
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  artifacts = new ArtifactStore(database.db);
  recorded = [];
  const server = workspaceServer({
    pages,
    tasks,
    artifacts,
    around: recordChanges({ pages, tasks, artifacts }, (change) =>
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
  database.close();
});

const call = (name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });

/** Takes back the last recorded change. */
function undoLast(): void {
  const change = recorded.at(-1)!;
  undoChange(
    { db: database.db, pages, tasks, artifacts },
    { targetId: change.ref.id, undo: change.undo },
  );
}

function pageText(id: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  return doc.getXmlFragment('content').toString();
}

describe('recordChanges and undoChange', () => {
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
            },
            {
              id: first.id,
              before: { status: 'todo', position: 1 },
              after: { status: 'done', position: 1 },
            },
            {
              id: second.id,
              before: { status: 'todo', position: 2 },
              after: { status: 'done', position: 2 },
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
      ['Trailer', 'todo', 1, 'none'],
      ['Press kit', 'todo', 2, 'none'],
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
