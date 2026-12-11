import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { pages } from './db/schema.ts';
import { PageError, PageStore } from './pages.ts';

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

describe('PageStore', () => {
  it('creates pages at the end of their parent', () => {
    const a = store.create(null, 'A');
    store.create(null, 'B');
    store.create(a.id, 'A1');
    store.create(a.id, 'A2');
    expect(children(null)).toEqual(['A', 'B']);
    expect(children(a.id)).toEqual(['A1', 'A2']);
  });

  it('reorders within a parent', () => {
    store.create(null, 'A');
    store.create(null, 'B');
    const c = store.create(null, 'C');
    store.move(c.id, null, 0);
    expect(children(null)).toEqual(['C', 'A', 'B']);
  });

  it('moves down within a parent and keeps the others in order', () => {
    const a = store.create(null, 'A');
    store.create(null, 'B');
    store.create(null, 'C');
    store.create(null, 'D');
    const changed = store.move(a.id, null, 2);
    expect(children(null)).toEqual(['B', 'C', 'A', 'D']);
    // Only the moved page takes a new position.
    expect(changed.map((p) => p.title)).toEqual(['A']);
  });

  it('changes nothing when a page moves to where it is', () => {
    store.create(null, 'A');
    const b = store.create(null, 'B');
    store.create(null, 'C');
    const kinds: string[] = [];
    store.onChange((change) => kinds.push(change.kind));
    expect(store.move(b.id, null, 1)).toEqual([]);
    expect(kinds).toEqual([]);
    expect(children(null)).toEqual(['A', 'B', 'C']);
  });

  it('spreads out pages numbered 0, 1, 2 the first time one moves between them', () => {
    const titles = ['A', 'B', 'C', 'D', 'E'];
    const made = titles.map((title) => store.create(null, title));
    // Positions as they were before sort keys: each page's index.
    made.forEach((page, index) =>
      database.db
        .update(pages)
        .set({ position: index })
        .where(eq(pages.id, page.id))
        .run(),
    );
    store.move(made[4]!.id, null, 2);
    expect(children(null)).toEqual(['A', 'B', 'E', 'C', 'D']);
    // Now there is room: the next move writes one page.
    expect(store.move(made[0]!.id, null, 3).map((p) => p.title)).toEqual(['A']);
    expect(children(null)).toEqual(['B', 'E', 'C', 'A', 'D']);
  });

  it('keeps the order of many moves to the same spot', () => {
    const expected = ['A', 'B'];
    for (const title of expected) store.create(null, title);
    for (let i = 0; i < 60; i++) {
      const page = store.create(null, `P${i}`);
      store.move(page.id, null, 1);
      expected.splice(1, 0, `P${i}`);
    }
    expect(children(null)).toEqual(expected);
  });

  it('moves into another parent and closes the gap it leaves', () => {
    const a = store.create(null, 'A');
    const b = store.create(null, 'B');
    store.create(null, 'C');
    store.create(a.id, 'A1');
    const changed = store.move(b.id, a.id, 0);
    expect(children(null)).toEqual(['A', 'C']);
    expect(children(a.id)).toEqual(['B', 'A1']);
    expect(changed.map((p) => p.title)).toEqual(['B']);
  });

  it('refuses to move a page into its own subtree', () => {
    const a = store.create(null, 'A');
    const a1 = store.create(a.id, 'A1');
    expect(() => store.move(a.id, a1.id, 0)).toThrow(PageError);
    expect(() => store.move(a.id, a.id, 0)).toThrow(PageError);
  });

  it('moves a deleted page with its descendants to the trash', () => {
    const a = store.create(null, 'A');
    const a1 = store.create(a.id, 'A1');
    const a1x = store.create(a1.id, 'A1x');
    store.create(null, 'B');
    expect(store.delete(a.id).sort()).toEqual([a.id, a1.id, a1x.id].sort());
    expect(children(null)).toEqual(['B']);
    expect(store.list()).toHaveLength(1);
    expect(() => store.load(a1x.id)).toThrow(PageError);
  });

  it('gives a page an icon and takes it away', () => {
    const page = store.create(null, 'Design doc');
    expect(page.icon).toBe('');
    expect(store.setIcon(page.id, ' 🎮 ').icon).toBe('🎮');
    expect(store.list()[0]).toMatchObject({ title: 'Design doc', icon: '🎮' });
    expect(store.setIcon(page.id, '').icon).toBe('');
    store.delete(page.id);
    expect(() => store.setIcon(page.id, '🎮')).toThrow(PageError);
  });

  it('merges editor updates into the stored document', () => {
    const page = store.create(null, 'Notes');
    const editor = new Y.Doc();
    Y.applyUpdate(editor, store.load(page.id));
    editor.getText('t').insert(0, 'hello');
    store.applyUpdate(page.id, Y.encodeStateAsUpdate(editor));
    editor.getText('t').insert(5, ' world');
    store.applyUpdate(page.id, Y.encodeStateAsUpdate(editor));

    const reader = new Y.Doc();
    Y.applyUpdate(reader, store.load(page.id));
    expect(reader.getText('t').toString()).toBe('hello world');
  });

  it('refuses an update that is not Yjs', () => {
    const page = store.create(null, 'Notes');
    expect(() =>
      store.applyUpdate(page.id, new Uint8Array([255, 1, 2, 3])),
    ).toThrow(PageError);
  });
});

describe('PageStore on disk', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-pages-'));
  });
  afterEach(() =>
    rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }),
  );

  it('keeps pages and content across a restart', () => {
    const path = join(dir, 'workspace.sqlite');
    const first = openDatabase(path);
    const pagesBefore = new PageStore(first.db);
    const page = pagesBefore.create(null, 'Kept');
    const doc = new Y.Doc();
    doc.getText('t').insert(0, 'still here');
    pagesBefore.applyUpdate(page.id, Y.encodeStateAsUpdate(doc));
    first.close();

    const second = openDatabase(path);
    const pagesAfter = new PageStore(second.db);
    expect(pagesAfter.list().map((p) => p.title)).toEqual(['Kept']);
    const reader = new Y.Doc();
    Y.applyUpdate(reader, pagesAfter.load(page.id));
    expect(reader.getText('t').toString()).toBe('still here');
    second.close();
  });

  it('keeps the order of moved pages across a restart', () => {
    const path = join(dir, 'workspace.sqlite');
    const first = openDatabase(path);
    const before = new PageStore(first.db);
    const [a, , c] = ['A', 'B', 'C'].map((title) => before.create(null, title));
    before.move(c!.id, null, 0);
    before.move(a!.id, null, 1);
    first.close();

    const second = openDatabase(path);
    const after = new PageStore(second.db);
    expect(after.list().map((p) => p.title)).toEqual(['C', 'A', 'B']);
    second.close();
  });
});
