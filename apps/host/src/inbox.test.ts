import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { addToInbox } from './inbox.ts';
import { type PageChange, PageStore } from './pages.ts';

let database: OpenedDatabase;
let store: PageStore;

beforeEach(() => {
  database = openDatabase(':memory:');
  store = new PageStore(database.db);
});
afterEach(() => database.close());

/** The page's paragraphs as plain text. */
function lines(id: string): string[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, store.load(id));
  const text = doc
    .getXmlFragment(PAGE_CONTENT_FIELD)
    .toArray()
    .map((node) =>
      node instanceof Y.XmlElement ? node.toArray().join('') : '',
    );
  doc.destroy();
  return text;
}

describe('addToInbox', () => {
  it('creates the Inbox at the end of the top level the first time', () => {
    const notes = store.create(null, 'Notes');
    const first = addToInbox(store, 'Buy milk');
    expect(first.created).toBe(true);
    const inbox = store.list().find((page) => page.id === first.pageId);
    expect(inbox).toMatchObject({ title: 'Inbox', parentId: null });
    expect(inbox?.position).toBeGreaterThan(notes.position);
    expect(lines(first.pageId)).toEqual(['Buy milk']);
  });

  it('adds to the end of an existing Inbox, whatever its case', () => {
    const inbox = store.create(null, ' inbox ');
    addToInbox(store, 'One');
    const second = addToInbox(store, 'Two\nThree');
    expect(second).toEqual({ pageId: inbox.id, created: false });
    expect(lines(inbox.id)).toEqual(['One', 'Two', 'Three']);
    expect(store.list()).toHaveLength(1);
  });

  it('ignores pages called Inbox that sit inside another page', () => {
    const parent = store.create(null, 'Projects');
    const nested = store.create(parent.id, 'Inbox');
    const result = addToInbox(store, 'Call Ann');
    expect(result.created).toBe(true);
    expect(result.pageId).not.toBe(nested.id);
  });

  it('tells every client, without an origin', () => {
    const changes: PageChange[] = [];
    store.onChange((change) => changes.push(change));
    addToInbox(store, 'Note');
    expect(changes.map((change) => change.kind)).toEqual(['tree', 'update']);
    expect(changes.every((change) => change.origin === undefined)).toBe(true);
  });
});
