import { MATCH_END, MATCH_START } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { PageStore } from './pages.ts';
import { ProjectStore } from './projects.ts';
import { TaskStore } from './tasks/store.ts';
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

  /** Says when page `id` last changed, as an edit then would have. */
  const setChanged = (id: string, at: string) =>
    database.db.$client
      .prepare('UPDATE pages SET updated_at = ? WHERE id = ?')
      .run(at, id);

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

  it('lists the latest pages for no words, and nothing for symbols', () => {
    const first = store.create(null, 'First');
    const second = store.create(null, 'Second');
    setChanged(first.id, '2026-12-01T09:00:00.000Z');
    setChanged(second.id, '2026-12-02T09:00:00.000Z');
    expect(store.search('')).toEqual([
      { id: second.id, title: 'Second', snippet: '' },
      { id: first.id, title: 'First', snippet: '' },
    ]);
    expect(store.search('"*')).toEqual([]);
  });

  it('keeps to a project and to when pages last changed', () => {
    const projects = new ProjectStore(
      database.db,
      store,
      new TaskStore(database.db),
    );
    const game = projects.create('Game');
    const inGame = store.create(null, 'Plan for the cave', undefined, game.id);
    const elsewhere = store.create(null, 'Plan for the garden');
    setChanged(inGame.id, '2026-12-05T10:00:00.000Z');
    setChanged(elsewhere.id, '2026-12-01T10:00:00.000Z');
    const titles = (scope: Parameters<PageStore['search']>[1]) =>
      store.search('plan', scope).map((hit) => hit.title);
    expect(titles({ projectId: game.id })).toEqual(['Plan for the cave']);
    expect(titles({ after: '2026-12-05T10:00:00.000Z' })).toEqual([
      'Plan for the cave',
    ]);
    // Any form of the same instant counts the same.
    expect(titles({ before: '2026-12-05T11:00:00+01:00' })).toEqual([
      'Plan for the garden',
    ]);
    expect(
      titles({ projectId: game.id, before: '2026-12-02T00:00:00Z' }),
    ).toEqual([]);
    expect(
      store.search('', { projectId: game.id }).map((hit) => hit.title),
    ).toEqual(['Plan for the cave']);
  });

  it('finds words inside other words and with one typo, after exact ones', () => {
    const planning = store.create(null, 'Planning');
    const lantern = store.create(null, 'Notes');
    store.applyUpdate(lantern.id, paragraphs('Light the lantern at dusk.'));
    const land = store.create(null, 'Landing page');
    // `lantern` starts with the word, so it comes before `Planning`.
    expect(store.search('lan').map((hit) => hit.id)).toEqual([
      land.id,
      lantern.id,
      planning.id,
    ]);
    const [found] = store.search('lanturn');
    expect(found?.id).toBe(lantern.id);
    expect(found?.snippet).toContain(`${MATCH_START}lantern${MATCH_END}`);
    expect(store.search('lan', { limit: 1 }).map((hit) => hit.id)).toEqual([
      land.id,
    ]);
    // Short words and words two typos away find nothing more.
    expect(store.search('la').map((hit) => hit.id)).toEqual([
      land.id,
      lantern.id,
    ]);
    expect(store.search('lanturns')).toEqual([]);
  });

  it('finds a new word with a typo right after it is saved', () => {
    expect(store.search('lanturn')).toEqual([]);
    const page = store.create(null, 'Lantern');
    expect(store.search('lanturn').map((hit) => hit.id)).toEqual([page.id]);
  });

  it('marks the matched words of a title', () => {
    store.create(null, 'Planning the cave');
    store.create(null, 'Notes');
    expect(store.search('lan cave')[0]?.titleMatch).toBe(
      `${MATCH_START}Planning${MATCH_END} the ${MATCH_START}cave${MATCH_END}`,
    );
    const body = store.create(null, 'Other');
    store.applyUpdate(body.id, paragraphs('cave'));
    expect(
      store.search('cave').find((hit) => hit.id === body.id),
    ).not.toHaveProperty('titleMatch');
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
