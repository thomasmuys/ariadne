import {
  CaptureMethods,
  PAGE_CONTENT_FIELD,
  type LinkPreview,
  type RpcInput,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { type PageChange, PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { NoteCapture } from './notes.ts';

const PICTURE = '0f8e6a3c-55b1-4b8e-9d55-8f4b8cf1a001';

let database: OpenedDatabase;
let pages: PageStore;
let projects: ProjectStore;
let previews: Map<string, LinkPreview>;
let fetched: string[];
let capture: NoteCapture;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  projects = new ProjectStore(database.db, pages, new TaskStore(database.db));
  previews = new Map();
  fetched = [];
  capture = new NoteCapture({
    db: database.db,
    pages,
    hasProject: (id) => projects.list().some((project) => project.id === id),
    isPicture: (id) => id === PICTURE,
    preview: (url) => {
      fetched.push(url);
      return Promise.resolve(
        previews.get(url) ?? {
          url,
          title: '',
          description: '',
          siteName: '',
          image: null,
        },
      );
    },
  });
});
afterEach(() => database.close());

const add = (note: RpcInput<'capture.note'>) =>
  capture.add(CaptureMethods['capture.note'].params.parse(note));

/** The page's blocks: a paragraph's text, or a block's name and source. */
function blocks(id: string): string[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  const shown = doc
    .getXmlFragment(PAGE_CONTENT_FIELD)
    .toArray()
    .map((node) => {
      if (!(node instanceof Y.XmlElement)) return '';
      if (node.nodeName === 'paragraph') return node.toArray().join('');
      const source = node.getAttribute('url') ?? node.getAttribute('src');
      return `${node.nodeName} ${String(source)}`;
    });
  doc.destroy();
  return shown;
}

describe('NoteCapture', () => {
  it('makes the Inbox at the end of the top level the first time', async () => {
    const notes = pages.create(null, 'Notes');
    const first = await add({ text: 'Buy milk' });
    expect(first).toMatchObject({ title: 'Inbox', created: true });
    const inbox = pages.list().find((page) => page.id === first.pageId);
    expect(inbox).toMatchObject({ parentId: null, projectId: null });
    expect(inbox?.position).toBeGreaterThan(notes.position);
    expect(blocks(first.pageId)).toEqual(['Buy milk']);
  });

  it('adds to the end of an existing Inbox, whatever its case', async () => {
    const inbox = pages.create(null, ' inbox ');
    await add({ text: 'One' });
    const second = await add({ text: 'Two\nThree' });
    expect(second).toEqual({
      pageId: inbox.id,
      title: ' inbox ',
      created: false,
    });
    expect(blocks(inbox.id)).toEqual(['One', 'Two', 'Three']);
    expect(pages.list()).toHaveLength(1);
  });

  it('ignores pages called Inbox inside another page or a project', async () => {
    const parent = pages.create(null, 'Projects');
    const nested = pages.create(parent.id, 'Inbox');
    const game = projects.create('Game');
    const own = pages.create(null, 'Inbox', undefined, game.id);
    const result = await add({ text: 'Call Ann' });
    expect(result.created).toBe(true);
    expect([nested.id, own.id]).not.toContain(result.pageId);
  });

  it("adds to a project's own Inbox, made in the project", async () => {
    const game = projects.create('Game');
    pages.create(null, 'Inbox');
    const first = await add({
      text: 'Level idea',
      target: { kind: 'project', projectId: game.id },
    });
    const inbox = pages.list().find((page) => page.id === first.pageId);
    expect(inbox).toMatchObject({ title: 'Inbox', projectId: game.id });
    const second = await add({
      text: 'Boss idea',
      target: { kind: 'project', projectId: game.id },
    });
    expect(second).toMatchObject({ pageId: first.pageId, created: false });
    expect(blocks(first.pageId)).toEqual(['Level idea', 'Boss idea']);
  });

  it('refuses a project that is gone, before fetching anything', async () => {
    await expect(
      add({
        text: 'https://example.com',
        target: {
          kind: 'project',
          projectId: '0f8e6a3c-55b1-4b8e-9d55-8f4b8cf1a0ff',
        },
      }),
    ).rejects.toThrow('That project is no longer there');
    expect(fetched).toEqual([]);
  });

  it('adds to the end of a page picked as the target', async () => {
    const plan = pages.create(null, 'Plan');
    const result = await add({
      text: 'Ship it',
      target: { kind: 'page', pageId: plan.id },
    });
    expect(result).toEqual({ pageId: plan.id, title: 'Plan', created: false });
    expect(blocks(plan.id)).toEqual(['Ship it']);
  });

  it('refuses a page that is gone, before fetching anything', async () => {
    const plan = pages.create(null, 'Plan');
    pages.delete(plan.id);
    await expect(
      add({
        text: 'https://example.com',
        target: { kind: 'page', pageId: plan.id },
      }),
    ).rejects.toThrow('That page is no longer there');
    expect(fetched).toEqual([]);
  });

  it('adds a row to a database, titled with the first line', async () => {
    const reading = pages.create(null, 'Reading');
    pages.setDatabase(reading.id, true);
    const result = await add({
      text: 'Dune\nLent by Ann',
      target: { kind: 'page', pageId: reading.id },
    });
    expect(result).toMatchObject({ title: 'Dune', created: true });
    expect(pages.list().find((p) => p.id === result.pageId)?.parentId).toBe(
      reading.id,
    );
    expect(blocks(result.pageId)).toEqual(['Lent by Ann']);
    expect(blocks(reading.id)).toEqual([]);
  });

  it('turns lines that are only a web address into link cards', async () => {
    previews.set('https://example.com/', {
      url: 'https://example.com/',
      title: 'Example',
      description: '',
      siteName: '',
      image: null,
    });
    const { pageId } = await add({
      text: 'Read this\nhttps://example.com/\nsee https://example.org',
    });
    expect(blocks(pageId)).toEqual([
      'Read this',
      'linkCard https://example.com/',
      'see https://example.org',
    ]);
  });

  it('keeps links past the fifth as text', async () => {
    const text = Array.from(
      { length: 7 },
      (_, i) => `https://example.com/${i}`,
    ).join('\n');
    const { pageId } = await add({ text });
    const shown = blocks(pageId);
    expect(shown.filter((b) => b.startsWith('linkCard'))).toHaveLength(5);
    expect(shown.slice(5)).toEqual([
      'https://example.com/5',
      'https://example.com/6',
    ]);
  });

  it('adds pictures after the text, and refuses one never stored', async () => {
    const { pageId } = await add({ text: 'Whiteboard', pictures: [PICTURE] });
    expect(blocks(pageId)).toEqual([
      'Whiteboard',
      `image ariadne-file://files/${PICTURE}`,
    ]);
    await expect(
      add({ pictures: ['0f8e6a3c-55b1-4b8e-9d55-8f4b8cf1a002'] }),
    ).rejects.toThrow('A picture was not stored');
  });

  it('adds the web page as a card, then the text selected in it', async () => {
    const { pageId } = await add({
      text: 'Worth a look',
      webPage: {
        url: 'https://example.com/post',
        title: 'A post',
        selection: 'The **key** line.',
      },
    });
    expect(blocks(pageId)).toEqual([
      'Worth a look',
      'linkCard https://example.com/post',
      expect.stringContaining('key'),
    ]);
  });

  it('saves the entire selection as plain text in a new page with the note and its source', async () => {
    const selection =
      'first **literal** line\n' + 'word '.repeat(45_000) + 'last words';
    const original = pages.create(null, 'A post');
    const saved = await add({
      text: 'Worth a look',
      target: { kind: 'newPage', selection },
      webPage: { url: 'https://example.com/post', title: 'A post' },
    });
    expect(saved).toMatchObject({ title: 'A post', created: true });
    expect(saved.pageId).not.toBe(original.id);
    expect(blocks(saved.pageId)).toEqual([
      'Worth a look',
      'linkCard https://example.com/post',
      selection,
    ]);
    expect(blocks(original.id)).toEqual([]);
  });

  it('names a database row after the web page when there is no text', async () => {
    const reading = pages.create(null, 'Reading');
    pages.setDatabase(reading.id, true);
    const result = await add({
      webPage: { url: 'https://example.com/post', title: 'A post' },
      target: { kind: 'page', pageId: reading.id },
    });
    expect(result.title).toBe('A post');
    expect(blocks(result.pageId)).toEqual([
      'linkCard https://example.com/post',
    ]);
  });

  it('refuses a note with nothing in it', () => {
    expect(() =>
      CaptureMethods['capture.note'].params.parse({ text: '  ' }),
    ).toThrow('There is nothing to add.');
  });

  it('tells every client once, after the note is in', async () => {
    const changes: PageChange[] = [];
    pages.onChange((change) => changes.push(change));
    await add({ text: 'Note' });
    expect(changes.map((change) => change.kind)).toEqual(['tree', 'update']);
    expect(changes.every((change) => change.origin === undefined)).toBe(true);
  });
});
