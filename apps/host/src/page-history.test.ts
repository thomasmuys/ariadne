import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { AGENT_ORIGIN, AI_ORIGIN } from './origins.ts';
import { addText, replaceText } from './page-edit.ts';
import { MAX_VERSIONS, VERSION_PAUSE_MS } from './page-history.ts';
import { PageError, PageStore, type PageChange } from './pages.ts';
import { pageText } from './search.ts';

let database: OpenedDatabase;
let store: PageStore;
/** Stands in for an open editor (a client connection). */
const editor = { name: 'editor' };

beforeEach(() => {
  vi.useFakeTimers();
  database = openDatabase(':memory:');
  store = new PageStore(database.db);
});
afterEach(() => {
  vi.useRealTimers();
  database.close();
});

/** Makes a change to the page as `origin` would, through the store. */
function edit(id: string, change: (doc: Y.Doc) => void, origin?: unknown) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, store.load(id));
  const before = Y.encodeStateVector(doc);
  change(doc);
  store.applyUpdate(id, Y.encodeStateAsUpdate(doc, before), origin);
  doc.destroy();
}

function text(state: Uint8Array): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const result = pageText(doc);
  doc.destroy();
  return result;
}

const pageNow = (id: string) => text(store.load(id));

describe('page history', () => {
  it('keeps the page as it is now as a version, once, for an agent that got it', () => {
    const page = store.create(null, 'Instructions');
    expect(store.keepVersion(page.id)).toBeUndefined();
    const changes: PageChange[] = [];
    store.onChange((change) => changes.push(change));
    edit(page.id, (doc) => addText(doc, 'Use tabs', 'end'), editor);
    const kept = store.keepVersion(page.id);
    expect(kept?.author).toBe('user');
    expect(text(store.version(page.id, kept!.id))).toBe('Use tabs');
    expect(changes.some((change) => change.kind === 'versions')).toBe(true);
    // Nothing new: the same version, and the pause saves nothing more.
    expect(store.keepVersion(page.id)?.id).toBe(kept?.id);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    expect(store.history(page.id)).toHaveLength(1);
  });

  it('saves a version once editing pauses', () => {
    const page = store.create(null, 'Notes');
    edit(page.id, (doc) => addText(doc, 'One', 'end'), editor);
    edit(page.id, (doc) => addText(doc, 'Two', 'end'), editor);
    expect(store.history(page.id)).toEqual([]);

    vi.advanceTimersByTime(VERSION_PAUSE_MS - 1);
    edit(page.id, (doc) => addText(doc, 'Three', 'end'), editor);
    // Typing again restarts the wait.
    vi.advanceTimersByTime(VERSION_PAUSE_MS - 1);
    expect(store.history(page.id)).toEqual([]);

    vi.advanceTimersByTime(1);
    const [version, ...rest] = store.history(page.id);
    expect(rest).toEqual([]);
    expect(version).toMatchObject({ author: 'user', restoredFrom: null });
    expect(text(store.version(page.id, version!.id))).toBe('One\nTwo\nThree');
  });

  it('saves the page before an agent changes it, and the change after', () => {
    const page = store.create(null, 'Plan');
    edit(page.id, (doc) => addText(doc, 'My own words', 'end'), editor);

    // The agent comes before the pause: the user's work is kept first.
    edit(
      page.id,
      (doc) => replaceText(doc, 'My own words', 'Rewritten'),
      AGENT_ORIGIN,
    );
    edit(page.id, (doc) => addText(doc, 'More', 'end'), AGENT_ORIGIN);
    const [mine] = store.history(page.id);
    expect(mine?.author).toBe('user');
    expect(text(store.version(page.id, mine!.id))).toBe('My own words');

    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    const [agents] = store.history(page.id);
    expect(agents?.author).toBe('agent');
    expect(text(store.version(page.id, agents!.id))).toBe('Rewritten\nMore');
  });

  it('names the AI panel and keeps a version between AI and user edits', () => {
    const page = store.create(null, 'Draft');
    edit(page.id, (doc) => addText(doc, 'Hello', 'end'), AI_ORIGIN);
    edit(page.id, (doc) => addText(doc, 'Mine', 'end'), editor);
    expect(store.history(page.id).map((v) => v.author)).toEqual(['ai']);
  });

  it('saves a page changed before a restart before an agent changes it', () => {
    const page = store.create(null, 'Old');
    edit(page.id, (doc) => addText(doc, 'Typed last week', 'end'), editor);
    // The host restarted before the pause: nothing is pending any more.
    const restarted = new PageStore(database.db);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, restarted.load(page.id));
    const before = Y.encodeStateVector(doc);
    addText(doc, 'Agent', 'end');
    restarted.applyUpdate(
      page.id,
      Y.encodeStateAsUpdate(doc, before),
      AGENT_ORIGIN,
    );
    const [version] = restarted.history(page.id);
    expect(version?.author).toBe('user');
    expect(text(restarted.version(page.id, version!.id))).toBe(
      'Typed last week',
    );
  });

  it('saves no version when nothing changed since the last one', () => {
    const page = store.create(null, 'Same');
    edit(page.id, (doc) => addText(doc, 'Text', 'end'), editor);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    // An agent change right after the version needs no second copy first.
    edit(page.id, (doc) => addText(doc, 'Agent', 'end'), AGENT_ORIGIN);
    expect(store.history(page.id).map((v) => v.author)).toEqual(['user']);
    // The user's next edit keeps the agent's change as its own version; an
    // edit that changes nothing adds none after the pause.
    edit(page.id, () => {}, editor);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    expect(store.history(page.id).map((v) => v.author)).toEqual([
      'agent',
      'user',
    ]);
  });

  it('restores an earlier version as a new change and a new version', () => {
    const page = store.create(null, 'Doc');
    edit(page.id, (doc) => addText(doc, 'Original', 'end'), editor);
    edit(
      page.id,
      (doc) => {
        replaceText(doc, 'Original', 'Agent text');
        addText(doc, 'Agent extra', 'start');
      },
      AGENT_ORIGIN,
    );
    const before = store.history(page.id)[0]!;
    expect(pageNow(page.id)).toBe('Agent extra\nAgent text');

    const changes: PageChange[] = [];
    store.onChange((change) => changes.push(change));
    const { update } = store.restore(page.id, before.id, editor);
    expect(pageNow(page.id)).toBe('Original');

    const versions = store.history(page.id);
    // The agent's change was saved first, then the restore.
    expect(versions.map((v) => [v.author, v.restoredFrom])).toEqual([
      ['user', before.createdAt],
      ['agent', null],
      ['user', null],
    ]);
    expect(text(store.version(page.id, versions[1]!.id))).toBe(
      'Agent extra\nAgent text',
    );
    expect(changes.map((c) => c.kind)).toEqual(['update', 'versions']);
    expect(changes[0]).toMatchObject({ origin: editor });
    // Nothing more is pending: the pause adds no version.
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    expect(store.history(page.id)).toHaveLength(3);

    // The returned update brings an editor with the agent's text to the restore.
    const stale = new Y.Doc();
    Y.applyUpdate(stale, store.version(page.id, versions[1]!.id));
    Y.applyUpdate(stale, update);
    expect(pageNow(page.id)).toBe(text(Y.encodeStateAsUpdate(stale)));
  });

  it('keeps the user’s own pending edits when restoring over them', () => {
    const page = store.create(null, 'Doc');
    edit(page.id, (doc) => addText(doc, 'Original', 'end'), editor);
    edit(page.id, (doc) => replaceText(doc, 'Original', 'Agent'), AGENT_ORIGIN);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    // The user works on the agent's text, then restores the older version.
    edit(page.id, (doc) => addText(doc, 'My new line', 'end'), editor);
    const original = store.history(page.id).at(-1)!;
    store.restore(page.id, original.id, editor);
    const versions = store.history(page.id);
    expect(versions[0]?.restoredFrom).toBe(original.createdAt);
    expect(text(store.version(page.id, versions[1]!.id))).toBe(
      'Agent\nMy new line',
    );
  });

  it('keeps what is pending when a change fails', () => {
    const page = store.create(null, 'Doc');
    edit(page.id, (doc) => addText(doc, 'Agent text', 'end'), AGENT_ORIGIN);
    expect(() =>
      store.applyUpdate(page.id, new Uint8Array([255, 1, 2]), editor),
    ).toThrow(PageError);
    expect(() => store.restore(page.id, 999, editor)).toThrow(PageError);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    expect(store.history(page.id).map((v) => v.author)).toEqual(['agent']);
  });

  it('keeps formatting and links when restoring', () => {
    const page = store.create(null, 'Rich');
    edit(
      page.id,
      (doc) => {
        const paragraph = new Y.XmlElement('paragraph');
        const run = new Y.XmlText();
        run.insert(0, 'bold', { bold: true });
        paragraph.insert(0, [run]);
        doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, [paragraph]);
      },
      editor,
    );
    edit(page.id, (doc) => replaceText(doc, 'bold', 'plain'), AI_ORIGIN);
    const [before] = store.history(page.id);
    store.restore(page.id, before!.id, editor);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, store.load(page.id));
    expect(doc.getXmlFragment(PAGE_CONTENT_FIELD).toString()).toBe(
      '<paragraph><bold>bold</bold></paragraph>',
    );
  });

  it('refuses a version of another page', () => {
    const a = store.create(null, 'A');
    const b = store.create(null, 'B');
    edit(a.id, (doc) => addText(doc, 'A text', 'end'), editor);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    const [version] = store.history(a.id);
    expect(() => store.version(b.id, version!.id)).toThrow(PageError);
    expect(() => store.restore(b.id, version!.id, editor)).toThrow(PageError);
    expect(() => store.history('00000000-0000-4000-8000-000000000000')).toThrow(
      PageError,
    );
  });

  it('saves pending versions when the host stops', () => {
    const page = store.create(null, 'Late');
    edit(page.id, (doc) => addText(doc, 'Last words', 'end'), editor);
    const saved: string[] = [];
    store.onChange((change) => {
      if (change.kind === 'versions') saved.push(change.id);
    });
    store.flushHistory();
    expect(saved).toEqual([page.id]);
    expect(store.history(page.id)).toHaveLength(1);
  });

  it('keeps the newest versions only', () => {
    const page = store.create(null, 'Busy');
    for (let i = 0; i < MAX_VERSIONS + 5; i++) {
      edit(page.id, (doc) => addText(doc, `Line ${i}`, 'end'), editor);
      vi.advanceTimersByTime(VERSION_PAUSE_MS);
    }
    const versions = store.history(page.id);
    expect(versions).toHaveLength(MAX_VERSIONS);
    expect(text(store.version(page.id, versions.at(-1)!.id))).toMatch(
      /Line 5$/,
    );
  });

  it('keeps the history of a page in the trash', () => {
    const page = store.create(null, 'Trashed');
    edit(page.id, (doc) => addText(doc, 'Text', 'end'), editor);
    store.delete(page.id);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    store.trash.untrash(page.id);
    expect(store.history(page.id)).toHaveLength(1);
  });

  it('forgets versions with a page deleted for good', () => {
    const page = store.create(null, 'Gone');
    edit(page.id, (doc) => addText(doc, 'Text', 'end'), editor);
    store.delete(page.id);
    store.trash.deleteForever(page.id);
    vi.advanceTimersByTime(VERSION_PAUSE_MS);
    expect(
      database.db.$client
        .prepare('SELECT count(*) AS n FROM page_versions')
        .get(),
    ).toEqual({ n: 0 });
  });
});
