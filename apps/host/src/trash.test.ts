import { TRASH_DAYS } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { commentOnPassage, CommentStore } from './comments.ts';
import { DailyNotes } from './daily.ts';
import { eq } from 'drizzle-orm';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { pages } from './db/schema.ts';
import { addText } from './page-edit.ts';
import { PageError, PageStore, type PageChange } from './pages.ts';
import { ProjectStore } from './projects.ts';
import { ShortcutStore } from './shortcuts.ts';
import { TaskStore } from './tasks/store.ts';
import { TemplateService } from './templates.ts';

let database: OpenedDatabase;
let store: PageStore;

beforeEach(() => {
  database = openDatabase(':memory:');
  store = new PageStore(database.db);
});
afterEach(() => database.close());

/** Titles under a parent, in order. */
function children(parentId: string | null): string[] {
  return store
    .list()
    .filter((p) => p.parentId === parentId)
    .sort((a, b) => a.position - b.position)
    .map((p) => p.title);
}

function write(id: string, text: string): void {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, store.load(id));
  const before = Y.encodeStateVector(doc);
  addText(doc, text, 'end');
  store.applyUpdate(id, Y.encodeStateAsUpdate(doc, before));
  doc.destroy();
}

/** Adds a chip linking to `target` to page `id`. */
function link(id: string, target: string): void {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, store.load(id));
  const before = Y.encodeStateVector(doc);
  const paragraph = new Y.XmlElement('paragraph');
  const chip = new Y.XmlElement('pageLink');
  chip.setAttribute('pageId', target);
  paragraph.insert(0, [chip]);
  doc.getXmlFragment('content').push([paragraph]);
  store.applyUpdate(id, Y.encodeStateAsUpdate(doc, before));
  doc.destroy();
}

const count = (table: string) =>
  (
    database.db.$client.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
      n: number;
    }
  ).n;

describe('Trash', () => {
  it('moves a page and its subpages to the trash', () => {
    const a = store.create(null, 'A');
    const a1 = store.create(a.id, 'A1');
    const a1x = store.create(a1.id, 'A1x');
    store.create(null, 'B');
    const changes: PageChange[] = [];
    store.onChange((change) => changes.push(change));

    expect(store.delete(a.id).sort()).toEqual([a.id, a1.id, a1x.id].sort());
    expect(children(null)).toEqual(['B']);
    expect(changes.map((c) => c.kind)).toEqual(['tree']);
    expect(store.trash.list()).toEqual([
      expect.objectContaining({ id: a.id, title: 'A', subpages: 2 }),
    ]);
    // Trashed pages count as missing for everything else.
    expect(() => store.load(a1x.id)).toThrow(PageError);
    expect(() => store.rename(a1.id, 'New')).toThrow(PageError);
    expect(() => store.create(a.id, 'Inside')).toThrow(PageError);
    expect(() => store.move(a.id, null, 0)).toThrow(PageError);
  });

  it('restores a page where it was, with its subpages and content', () => {
    const parent = store.create(null, 'Parent');
    store.create(parent.id, 'First');
    const page = store.create(parent.id, 'Second');
    const inside = store.create(page.id, 'Inside');
    store.create(parent.id, 'Third');
    write(inside.id, 'Kept text');

    store.delete(page.id);
    expect(children(parent.id)).toEqual(['First', 'Third']);
    const restored = store.trash.untrash(page.id);

    expect(restored.map((p) => p.title).sort()).toEqual(['Inside', 'Second']);
    expect(children(parent.id)).toEqual(['First', 'Second', 'Third']);
    expect(children(page.id)).toEqual(['Inside']);
    expect(store.search('kept')).toEqual([
      expect.objectContaining({ id: inside.id }),
    ]);
    expect(store.trash.list()).toEqual([]);
  });

  it('restores a page to its index when its siblings spread out meanwhile', () => {
    const made = ['A', 'B', 'C', 'D', 'E'].map((title) =>
      store.create(null, title),
    );
    // Positions with no room between them, as before sort keys.
    made.forEach((page, index) =>
      database.db
        .update(pages)
        .set({ position: index })
        .where(eq(pages.id, page.id))
        .run(),
    );
    store.delete(made[2]!.id);
    // No room between A and B: the pages around them spread out.
    store.move(made[4]!.id, null, 1);
    expect(children(null)).toEqual(['A', 'E', 'B', 'D']);
    store.trash.untrash(made[2]!.id);
    expect(children(null)).toEqual(['A', 'E', 'C', 'B', 'D']);
  });

  it('restores to the top level when its parent is gone', () => {
    const parent = store.create(null, 'Parent');
    const page = store.create(parent.id, 'Child');
    store.create(null, 'Other');
    store.delete(page.id);
    store.delete(parent.id);
    store.trash.deleteForever(parent.id);

    store.trash.untrash(page.id);
    expect(children(null)).toEqual(['Other', 'Child']);
  });

  it('restores to the top level while its parent is in the trash too', () => {
    const parent = store.create(null, 'Parent');
    const page = store.create(parent.id, 'Child');
    store.delete(page.id);
    store.delete(parent.id);
    // Each was trashed on its own, so each is restored on its own.
    expect(store.trash.list().map((p) => [p.title, p.subpages])).toEqual(
      expect.arrayContaining([
        ['Parent', 0],
        ['Child', 0],
      ]),
    );
    store.trash.untrash(page.id);
    expect(children(null)).toEqual(['Child']);
    store.trash.untrash(parent.id);
    expect(children(null)).toEqual(['Parent', 'Child']);
  });

  it('keeps a trashed page out of the way of a parent deleted for good', () => {
    const parent = store.create(null, 'Parent');
    const page = store.create(parent.id, 'Child');
    write(page.id, 'Still here');
    store.delete(page.id);
    store.delete(parent.id);
    store.trash.empty([page.id, parent.id]);
    // Emptying took both; deleting the parent alone would not have.
    expect(store.trash.list()).toEqual([]);

    const again = store.create(null, 'Parent');
    const child = store.create(again.id, 'Child');
    store.delete(child.id);
    store.delete(again.id);
    store.trash.deleteForever(again.id);
    expect(store.trash.list().map((p) => p.id)).toEqual([child.id]);
  });

  it('only restores or deletes pages that were trashed themselves', () => {
    const a = store.create(null, 'A');
    const inside = store.create(a.id, 'Inside');
    expect(() => store.trash.untrash(a.id)).toThrow(PageError);
    expect(() => store.trash.deleteForever(a.id)).toThrow(PageError);
    store.delete(a.id);
    expect(() => store.trash.untrash(inside.id)).toThrow(PageError);
    expect(() => store.trash.deleteForever(inside.id)).toThrow(PageError);
  });

  it('deletes for good with content and history', () => {
    const a = store.create(null, 'A');
    const inside = store.create(a.id, 'Inside');
    write(inside.id, 'Text');
    store.delete(a.id);
    expect(store.trash.deleteForever(a.id).sort()).toEqual(
      [a.id, inside.id].sort(),
    );
    expect(count('pages')).toBe(0);
    expect(count('page_docs')).toBe(0);
    expect(store.trash.list()).toEqual([]);
  });

  it('empties the trash and removes pages trashed over 30 days ago', () => {
    const old = store.create(null, 'Old');
    const recent = store.create(null, 'Recent');
    const kept = store.create(null, 'Kept');
    store.delete(old.id);
    store.delete(recent.id);
    database.db.$client
      .prepare('UPDATE pages SET trashed_at = ? WHERE id = ?')
      .run('2026-01-01T00:00:00.000Z', old.id);

    const at = new Date(Date.parse('2026-01-01T00:00:00.000Z'));
    at.setUTCDate(at.getUTCDate() + TRASH_DAYS - 1);
    expect(store.trash.purgeExpired(at)).toEqual([]);
    expect(store.trash.purgeExpired()).toEqual([old.id]);
    expect(store.trash.list().map((p) => p.id)).toEqual([recent.id]);

    expect(store.trash.empty([recent.id])).toEqual([recent.id]);
    expect(store.trash.list()).toEqual([]);
    expect(store.list().map((p) => p.id)).toEqual([kept.id]);
  });

  it('empties only the pages the user saw in the trash', () => {
    const seen = store.create(null, 'Seen');
    const later = store.create(null, 'Later');
    store.delete(seen.id);
    store.delete(later.id);
    expect(store.trash.empty([seen.id])).toEqual([seen.id]);
    expect(store.trash.list().map((p) => p.id)).toEqual([later.id]);
    expect(store.trash.empty([])).toEqual([]);
  });

  it('keeps the place under its parent when the project is deleted', () => {
    const tasks = new TaskStore(database.db);
    const projects = new ProjectStore(database.db, store, tasks);
    const project = projects.create('Game');
    const parent = store.create(null, 'Parent', undefined, project.id);
    store.create(parent.id, 'First');
    const page = store.create(parent.id, 'Second');
    store.create(parent.id, 'Third');
    store.delete(page.id);
    projects.delete(project.id);
    store.trash.untrash(page.id);
    expect(children(parent.id)).toEqual(['First', 'Second', 'Third']);
  });

  it('removes expired pages at start and then every hour', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-09T12:00:00.000Z') });
    try {
      const old = store.create(null, 'Old');
      store.delete(old.id);
      const trashedAt = (days: number) =>
        new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
      const age = database.db.$client.prepare(
        'UPDATE pages SET trashed_at = ? WHERE id = ?',
      );
      age.run(trashedAt(TRASH_DAYS + 1), old.id);
      const later = store.create(null, 'Later');
      store.delete(later.id);
      // Expires half an hour after the host started.
      age.run(trashedAt(TRASH_DAYS - 1 / 48), later.id);

      const stop = store.trash.purgeHourly();
      expect(store.trash.list().map((p) => p.id)).toEqual([later.id]);
      vi.advanceTimersByTime(60 * 60 * 1000);
      expect(store.trash.list()).toEqual([]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves trashed pages out of search, links and backlinks', () => {
    const source = store.create(null, 'Source');
    const target = store.create(null, 'Target words');
    link(source.id, target.id);
    link(target.id, source.id);
    write(target.id, 'findable');

    store.delete(target.id);
    expect(store.search('findable')).toEqual([]);
    expect(store.search('target')).toEqual([]);
    expect(store.links(source.id)).toEqual({ links: [], backlinks: [] });

    store.trash.untrash(target.id);
    expect(store.search('findable')).toHaveLength(1);
    expect(store.links(source.id)).toEqual({
      links: [{ id: target.id, title: 'Target words' }],
      backlinks: [{ id: target.id, title: 'Target words' }],
    });
  });

  it('keeps comments and stars for when the page comes back', () => {
    const comments = new CommentStore(database.db);
    const shortcuts = new ShortcutStore(database.db);
    const page = store.create(null, 'Notes');
    write(page.id, 'A passage to discuss');
    commentOnPassage(store, comments, page.id, 'passage', 'Why?', undefined);
    shortcuts.star({ kind: 'page', id: page.id }, true);

    store.delete(page.id);
    expect(comments.all()).toEqual([]);
    expect(shortcuts.list().favourites).toEqual([]);
    expect(() => shortcuts.star({ kind: 'page', id: page.id }, true)).toThrow();

    store.trash.untrash(page.id);
    expect(comments.all()).toHaveLength(1);
    expect(shortcuts.list().favourites).toEqual([
      expect.objectContaining({ id: page.id }),
    ]);
  });

  it('restores a page of a deleted project to the pages in no project', () => {
    const tasks = new TaskStore(database.db);
    const projects = new ProjectStore(database.db, store, tasks);
    const project = projects.create('Game');
    const page = store.create(null, 'Design', undefined, project.id);
    store.create(null, 'Loose');
    store.delete(page.id);
    projects.delete(project.id);

    const [restored] = store.trash.untrash(page.id);
    expect(restored).toMatchObject({ projectId: null, parentId: null });
    expect(children(null)).toEqual(['Loose', 'Design']);
  });

  it('makes a new daily note when the day’s note is in the trash', () => {
    const tasks = new TaskStore(database.db);
    const daily = new DailyNotes(
      database.db,
      store,
      tasks,
      new TemplateService(database.db, store, tasks),
    );
    const first = daily.open('2026-12-09', 'Today').page;
    store.delete(first.id);
    expect(daily.list()).toEqual([]);

    const second = daily.open('2026-12-09', 'Today');
    expect(second.created).toBe(true);
    expect(daily.list()).toEqual([
      { date: '2026-12-09', pageId: second.page.id },
    ]);
  });
});
