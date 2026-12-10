import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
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
    store.move(a.id, null, 2);
    expect(children(null)).toEqual(['B', 'C', 'A', 'D']);
    expect(
      store
        .list()
        .filter((p) => p.parentId === null)
        .map((p) => p.position)
        .sort(),
    ).toEqual([0, 1, 2, 3]);
  });

  it('moves into another parent and closes the gap it leaves', () => {
    const a = store.create(null, 'A');
    const b = store.create(null, 'B');
    store.create(null, 'C');
    store.create(a.id, 'A1');
    store.move(b.id, a.id, 0);
    expect(children(null)).toEqual(['A', 'C']);
    expect(children(a.id)).toEqual(['B', 'A1']);
    expect(store.list().find((p) => p.title === 'C')?.position).toBe(1);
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
    expect(store.list()[0]?.position).toBe(0);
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
});
