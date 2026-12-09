import { MATCH_END, MATCH_START } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { PageStore } from './pages.ts';
import { matchQuery, pageText } from './search.ts';

/** A Yjs update that appends paragraphs, the way the editor stores them. */
function paragraphs(...texts: string[]): Uint8Array {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('content');
  for (const text of texts) {
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText(text)]);
    fragment.push([paragraph]);
  }
  return Y.encodeStateAsUpdate(doc);
}

describe('pageText', () => {
  it('reads blocks, nested blocks and formatted text', () => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('content');
    const heading = new Y.XmlElement('heading');
    const text = new Y.XmlText('Weaving ');
    heading.insert(0, [text]);
    fragment.push([heading]);
    text.insert(text.length, 'threads', { bold: true });
    const list = new Y.XmlElement('bulletList');
    const item = new Y.XmlElement('listItem');
    const inner = new Y.XmlElement('paragraph');
    inner.insert(0, [new Y.XmlText('Cut the loom')]);
    item.insert(0, [inner]);
    list.insert(0, [item]);
    fragment.push([list]);
    expect(pageText(doc)).toBe('Weaving threads\nCut the loom');
  });
});

describe('pageText of link cards', () => {
  it('includes the card title, description and site', () => {
    const doc = new Y.Doc();
    const card = new Y.XmlElement('linkCard');
    card.setAttribute('url', 'https://example.com/');
    card.setAttribute('title', 'Loom guide');
    card.setAttribute('description', 'How to warp');
    doc.getXmlFragment('content').push([card]);
    expect(pageText(doc)).toBe('Loom guide How to warp example.com');
  });
});

describe('matchQuery', () => {
  it('quotes each word and makes it a prefix', () => {
    expect(matchQuery('weav thr')).toBe('"weav"* "thr"*');
  });

  it('drops FTS5 syntax from user input', () => {
    expect(matchQuery('a" OR body:x*')).toBe('"a"* "OR"* "body"* "x"*');
    expect(matchQuery('  -*" ')).toBeUndefined();
  });
});

describe('PageStore.search', () => {
  let database: OpenedDatabase;
  let store: PageStore;

  beforeEach(() => {
    database = openDatabase(':memory:');
    store = new PageStore(database.db);
  });
  afterEach(() => database.close());

  it('finds a page by a word in its body as soon as it is saved', () => {
    const page = store.create(null, 'Game ideas');
    store.applyUpdate(
      page.id,
      paragraphs('A roguelike about weaving threads.'),
    );
    const [hit] = store.search('weav');
    expect(hit?.id).toBe(page.id);
    expect(hit?.snippet).toContain(`${MATCH_START}weaving${MATCH_END}`);
  });

  it('finds pages by title, follows renames and ranks titles first', () => {
    const body = store.create(null, 'Notes');
    store.applyUpdate(body.id, paragraphs('Something about looms.'));
    const titled = store.create(null, 'Draft');
    store.rename(titled.id, 'Loom designs');
    expect(store.search('loom').map((h) => h.title)).toEqual([
      'Loom designs',
      'Notes',
    ]);
    expect(store.search('draft')).toEqual([]);
  });

  it('needs every word, ignores accents and case', () => {
    const page = store.create(null, 'Café plans');
    store.create(null, 'Cafe');
    expect(store.search('CAFE plans').map((h) => h.id)).toEqual([page.id]);
  });

  it('forgets deleted pages and their children', () => {
    const parent = store.create(null, 'Parent thread');
    store.create(parent.id, 'Child thread');
    store.delete(parent.id);
    expect(store.search('thread')).toEqual([]);
  });

  it('returns nothing for an empty or symbol-only query', () => {
    store.create(null, 'Anything');
    expect(store.search('')).toEqual([]);
    expect(store.search('"*')).toEqual([]);
  });

  it('indexes text of pages that existed before search', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-search-'));
    try {
      const path = join(dir, 'workspace.db');
      const first = openDatabase(path);
      const page = new PageStore(first.db).create(null, 'Old page');
      new PageStore(first.db).applyUpdate(
        page.id,
        paragraphs('Written before the index'),
      );
      // Simulate an older workspace: empty bodies and no index version.
      first.db.$client.prepare("UPDATE page_search SET body = ''").run();
      first.db.$client.prepare('DELETE FROM workspace_meta').run();
      first.close();

      const second = openDatabase(path);
      expect(new PageStore(second.db).search('written')[0]?.id).toBe(page.id);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});

describe('PageStore.search after failures', () => {
  it('keeps the index unchanged when an update targets a missing page', () => {
    const database = openDatabase(':memory:');
    const store = new PageStore(database.db);
    const page = store.create(null, 'Kept');
    store.applyUpdate(page.id, paragraphs('original words'));
    expect(() =>
      store.applyUpdate(crypto.randomUUID(), paragraphs('stray words')),
    ).toThrow();
    expect(store.search('stray')).toEqual([]);
    expect(store.search('original')[0]?.id).toBe(page.id);
    store.delete(page.id);
    expect(store.search('original')).toEqual([]);
    database.close();
  });
});
