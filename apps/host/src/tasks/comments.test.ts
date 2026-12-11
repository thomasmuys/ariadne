import { activityEntryText, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { fromMarkdown } from '../markdown/parse.ts';
import { toMarkdown } from '../markdown/write.ts';
import { ActorOrigin } from '../origins.ts';
import { TaskStore, type TaskChange } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let heard: TaskChange[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T09:00:00Z'));
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  heard = [];
  tasks.onChange((change) => heard.push(change));
});
afterEach(() => {
  database.close();
  vi.useRealTimers();
});

/** A comment's words as the editor would send them. */
function words(markdown: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, fromMarkdown(markdown));
  return Y.encodeStateAsUpdate(doc);
}

/** What a stored comment says, as Markdown. */
function read(state: string | undefined): string {
  if (!state) return '';
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(state, 'base64'));
  return toMarkdown(doc);
}

const RUN = new ActorOrigin({
  kind: 'agent',
  name: 'Claude Code',
  runId: '11111111-1111-4111-8111-111111111111',
});
const OTHER_RUN = new ActorOrigin({
  kind: 'agent',
  name: 'Codex',
  runId: '22222222-2222-4222-8222-222222222222',
});

describe('task comments', () => {
  it('adds a comment as an entry of the task’s activity, newest first', () => {
    const task = tasks.create('Fix the jump');
    heard = [];
    const entry = tasks.comments.add(
      task.id,
      words('Tried it on **Windows**: still broken.'),
      undefined,
    );
    expect(entry).toMatchObject({
      kind: 'commented',
      taskId: task.id,
      actor: { kind: 'user' },
      at: '2026-12-11T09:00:00.000Z',
      comment: { editedAt: null, deletedAt: null },
    });
    expect(read(entry.comment?.state)).toBe(
      'Tried it on **Windows**: still broken.',
    );
    const [latest, created] = tasks.activity.list(task.id).entries;
    expect(latest).toEqual(entry);
    expect(created?.kind).toBe('created');
    expect(activityEntryText(entry)).toBe('You commented.');
    // Every window hears of it, so open activity loads again.
    expect(heard).toEqual([{ kind: 'list', origin: undefined }]);
    expect(tasks.changes.next().rows?.changed.map((t) => t.id)).toEqual([
      task.id,
    ]);
  });

  it('refuses a comment with nothing in it, or on a task in the trash', () => {
    const task = tasks.create('Fix the jump');
    expect(() => tasks.comments.add(task.id, words(''), undefined)).toThrow(
      'Write something in the comment first',
    );
    tasks.trash.put([task.id], undefined);
    expect(() =>
      tasks.comments.add(task.id, words('Hello'), undefined),
    ).toThrow('Task not found');
    expect(tasks.activity.list(task.id).entries.map((e) => e.kind)).toEqual([
      'trashed',
      'created',
    ]);
  });

  it('lets its author edit it, and notes when', () => {
    const task = tasks.create('Fix the jump');
    const { comment } = tasks.comments.add(task.id, words('First'), RUN);
    const id = comment?.id ?? '';
    vi.setSystemTime(new Date('2026-12-11T09:05:00Z'));
    const edited = tasks.comments.edit(id, words('Second'), RUN);
    expect(read(edited.comment?.state)).toBe('Second');
    expect(edited.comment?.editedAt).toBe('2026-12-11T09:05:00.000Z');
    // Still written when it was, by whom it was.
    expect(edited.at).toBe('2026-12-11T09:00:00.000Z');
    expect(edited.actor).toMatchObject({ name: 'Claude Code' });
  });

  it('refuses changes from anyone but its author', () => {
    const task = tasks.create('Fix the jump');
    const mine = tasks.comments.add(task.id, words('Mine'), undefined);
    const theirs = tasks.comments.add(task.id, words('Theirs'), RUN);
    const refused = 'Only whoever wrote a comment can change it';
    expect(() =>
      tasks.comments.edit(theirs.comment?.id ?? '', words('No'), undefined),
    ).toThrow(refused);
    expect(() =>
      tasks.comments.delete(theirs.comment?.id ?? '', OTHER_RUN),
    ).toThrow(refused);
    expect(() => tasks.comments.delete(mine.comment?.id ?? '', RUN)).toThrow(
      refused,
    );
    expect(
      read(tasks.comments.find(theirs.comment?.id ?? '')?.comment?.state),
    ).toBe('Theirs');
  });

  it('deletes a comment’s words, keeps its place, and can put them back', () => {
    const task = tasks.create('Fix the jump');
    const { comment } = tasks.comments.add(task.id, words('Oops'), undefined);
    const id = comment?.id ?? '';
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
    const deleted = tasks.comments.delete(id, undefined);
    expect(deleted.comment).toEqual({
      id,
      state: '',
      editedAt: null,
      deletedAt: '2026-12-11T10:00:00.000Z',
    });
    expect(activityEntryText(deleted)).toBe(
      'You wrote a comment, since deleted.',
    );
    expect(() => tasks.comments.edit(id, words('Again'), undefined)).toThrow(
      'That comment was deleted',
    );
    // Deleting twice changes nothing more.
    heard = [];
    expect(tasks.comments.delete(id, undefined)).toEqual(deleted);
    expect(heard).toEqual([]);

    const restored = tasks.comments.restore(id, words('Oops'), undefined);
    expect(restored.comment?.deletedAt).toBeNull();
    expect(read(restored.comment?.state)).toBe('Oops');
    expect(() => tasks.comments.restore(id, words('Oops'), undefined)).toThrow(
      'That comment was not deleted',
    );
  });

  it('keeps comments while the task is in the trash, and forgets them with it', () => {
    const task = tasks.create('Fix the jump');
    const { comment } = tasks.comments.add(task.id, words('Keep'), undefined);
    const id = comment?.id ?? '';
    tasks.trash.put([task.id], undefined);
    expect(() => tasks.comments.delete(id, undefined)).toThrow(
      'Task not found',
    );
    tasks.trash.untrash([task.id], undefined);
    expect(read(tasks.comments.find(id)?.comment?.state)).toBe('Keep');

    tasks.trash.put([task.id], undefined);
    tasks.trash.deleteForever(task.id, undefined);
    expect(tasks.comments.find(id)).toBeUndefined();
  });
});

describe('searching comments', () => {
  it('finds a task by words in its comments, until the comment is deleted', () => {
    const task = tasks.create('Fix the jump');
    tasks.create('Polish menus');
    const { comment } = tasks.comments.add(
      task.id,
      words('The trampoline bounces too high'),
      undefined,
    );
    expect(
      tasks.search('trampol', { limit: 10 }).map((hit) => hit.key),
    ).toEqual(['T-1']);
    tasks.comments.delete(comment?.id ?? '', undefined);
    expect(tasks.search('trampoline', { limit: 10 })).toEqual([]);
  });

  it('still finds the description next to the comments', () => {
    const task = tasks.create('Fix the jump');
    tasks.writeDescription(
      task.id,
      (doc) =>
        doc
          .getXmlFragment(PAGE_CONTENT_FIELD)
          .insert(0, fromMarkdown('Happens on ladders')),
      undefined,
    );
    tasks.comments.add(task.id, words('Seen on ropes too'), undefined);
    expect(tasks.search('ladders', { limit: 10 })).toHaveLength(1);
    expect(tasks.search('ropes', { limit: 10 })).toHaveLength(1);
  });
});
