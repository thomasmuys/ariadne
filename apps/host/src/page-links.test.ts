import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { linkTargets } from './page-links.ts';
import { PageStore, type PageChange } from './pages.ts';

let database: OpenedDatabase;
let store: PageStore;

beforeEach(() => {
  database = openDatabase(':memory:');
  store = new PageStore(database.db);
});
afterEach(() => database.close());

/** A paragraph with a chip for each id, the way the editor stores it. */
function paragraphLinking(...ids: string[]): Y.XmlElement {
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [
    new Y.XmlText('See '),
    ...ids.map((id) => {
      const link = new Y.XmlElement('pageLink');
      link.setAttribute('pageId', id);
      link.setAttribute('title', 'stale');
      return link;
    }),
  ]);
  return paragraph;
}

/** Replaces a page's content with one paragraph linking to `ids`. */
function setLinks(id: string, ...ids: string[]): void {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, store.load(id));
  const before = Y.encodeStateVector(doc);
  const content = doc.getXmlFragment('content');
  doc.transact(() => {
    content.delete(0, content.length);
    content.insert(0, [paragraphLinking(...ids)]);
  });
  store.applyUpdate(id, Y.encodeStateAsUpdate(doc, before));
  doc.destroy();
}

describe('linkTargets', () => {
  it('finds chips anywhere, once each, in order, and skips bad ids', () => {
    const a = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
    const b = '1c8d4b3f-9a7e-4d2b-8f6c-3e5a7b9d1f20';
    const doc = new Y.Doc();
    const list = new Y.XmlElement('bulletList');
    const item = new Y.XmlElement('listItem');
    item.insert(0, [paragraphLinking(b)]);
    list.insert(0, [item]);
    doc
      .getXmlFragment('content')
      .insert(0, [paragraphLinking(a, 'not-an-id', b), list]);
    expect(linkTargets(doc)).toEqual([a, b]);
  });
});

describe('page links', () => {
  it('lists links and backlinks with current titles', () => {
    const levels = store.create(null, 'Levels');
    const combat = store.create(null, 'Combat');
    const story = store.create(null, 'Story');
    setLinks(levels.id, combat.id, story.id);
    setLinks(story.id, combat.id);

    expect(store.links(levels.id)).toEqual({
      links: [
        { id: combat.id, title: 'Combat' },
        { id: story.id, title: 'Story' },
      ],
      backlinks: [],
    });
    store.rename(levels.id, 'Level design');
    expect(store.links(combat.id).backlinks).toEqual([
      { id: levels.id, title: 'Level design' },
      { id: story.id, title: 'Story' },
    ]);
  });

  it('tells listeners which pages gained or lost a backlink', () => {
    const a = store.create(null, 'A');
    const b = store.create(null, 'B');
    const c = store.create(null, 'C');
    const changes: PageChange[] = [];
    store.onChange((change) => changes.push(change));

    setLinks(a.id, b.id);
    setLinks(a.id, c.id);
    setLinks(a.id, c.id);
    expect(changes.filter((change) => change.kind === 'backlinks')).toEqual([
      { kind: 'backlinks', ids: [b.id], origin: undefined },
      { kind: 'backlinks', ids: [c.id, b.id], origin: undefined },
    ]);
    expect(store.links(b.id).backlinks).toEqual([]);
  });

  it('leaves out deleted pages and ignores links to itself', () => {
    const a = store.create(null, 'A');
    const b = store.create(null, 'B');
    const c = store.create(null, 'C');
    setLinks(a.id, a.id, b.id);
    setLinks(c.id, a.id);
    expect(store.links(a.id).backlinks).toEqual([{ id: c.id, title: 'C' }]);
    store.delete(b.id);
    store.delete(c.id);
    expect(store.links(a.id)).toEqual({
      links: [{ id: a.id, title: 'A' }],
      backlinks: [],
    });
  });
});

describe('link index', () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'ariadne-links-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('is rebuilt from the pages when it is missing', () => {
    const path = join(dir, 'workspace.db');
    let opened = openDatabase(path);
    let pages = new PageStore(opened.db);
    const a = pages.create(null, 'A');
    const b = pages.create(null, 'B');
    const doc = new Y.Doc();
    doc.getXmlFragment('content').insert(0, [paragraphLinking(b.id)]);
    pages.applyUpdate(a.id, Y.encodeStateAsUpdate(doc));
    // As if the workspace came from before links were indexed.
    opened.db.$client.exec(
      "DELETE FROM page_links; DELETE FROM workspace_meta WHERE key = 'links.version'",
    );
    opened.close();

    opened = openDatabase(path);
    pages = new PageStore(opened.db);
    expect(pages.links(b.id).backlinks).toEqual([{ id: a.id, title: 'A' }]);
    opened.close();
  });
});
