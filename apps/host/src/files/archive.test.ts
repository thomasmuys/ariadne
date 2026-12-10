import { fileUrl, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  conversationMessages,
  conversations,
  linkPreviews,
  replyChanges,
} from '../db/schema.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { editPage } from '../page-edit.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';
import { FileArchive } from './archive.ts';

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG whose bytes differ by `seed`, so each gets its own row. */
function png(seed: string, padding = 16): Uint8Array {
  return Uint8Array.from([
    ...PNG_HEAD,
    ...Buffer.from(seed),
    ...new Uint8Array(padding),
  ]);
}

/** An image block showing `id`, as the editor stores it. */
function image(id: string): Y.XmlElement {
  const element = new Y.XmlElement('image');
  element.setAttribute('src', fileUrl(id));
  return element;
}

let folder: string;
let database: OpenedDatabase;
let workspace: Workspace;
let backingUp: boolean;
/** Files the store says were just stored. */
let fresh: Set<string>;
let archive: FileArchive;

function open(): void {
  database = openDatabase(join(folder, 'workspace.sqlite'));
  workspace = openWorkspace(database.db, {});
  archive = new FileArchive({
    db: database.db,
    files: { storedWithin: (id) => fresh.has(id) },
    backingUp: () => backingUp,
    forgetStalePreviews: () => workspace.linkPreviewer.forgetStale(),
  });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'ariadne-archive-'));
  backingUp = false;
  fresh = new Set();
  open();
});
afterEach(() => {
  database.close();
  rmSync(folder, { recursive: true, force: true });
});

const archived = () => archive.list().map((file) => file.id);
const store = (seed: string, padding?: number) =>
  workspace.files.put('image/png', png(seed, padding));

/** A page holding an image of each of `ids`. */
function pageWith(...ids: string[]): string {
  const page = workspace.pages.create(null, 'Page');
  editPage(workspace.pages, page.id, (doc) => {
    doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, ids.map(image));
  });
  return page.id;
}

/** Empties a page, as deleting every block in the editor would. */
function clear(pageId: string): void {
  editPage(workspace.pages, pageId, (doc) => {
    const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
    content.delete(0, content.length);
  });
}

describe('File archive', () => {
  it('lists only files nothing refers to', () => {
    const used = store('used');
    const unused = store('unused');
    pageWith(used);
    expect(archived()).toEqual([unused]);
    expect(archive.list()[0]).toMatchObject({
      id: unused,
      type: 'image/png',
      size: png('unused').length,
    });
  });

  it('keeps a file two pages share until neither has it', () => {
    const shared = store('shared');
    const first = pageWith(shared);
    const second = pageWith(shared);
    clear(first);
    expect(archived()).toEqual([]);
    // Deleting the pages for good also drops their versions.
    for (const id of [first, second]) {
      workspace.pages.delete(id);
      workspace.pages.trash.deleteForever(id);
    }
    expect(archived()).toEqual([shared]);
  });

  it('lists a file taken out of its only page, unless a version shows it', () => {
    const old = store('old');
    const kept = store('kept');
    const page = pageWith(old);
    clear(page);
    // Made in the same millisecond, so ordered by random id: compare as sets.
    expect(new Set(archived())).toEqual(new Set([kept, old]));

    // A version saved while the page still showed it keeps it in use.
    const other = pageWith(kept);
    workspace.pages.flushHistory();
    expect(workspace.pages.history(other)).toHaveLength(1);
    clear(other);
    expect(archived()).toEqual([old]);
  });

  it('leaves out a file just stored, which a page may be about to use', () => {
    const pasted = store('pasted');
    fresh.add(pasted);
    expect(archived()).toEqual([]);
    expect(archive.deleteForever([pasted]).deleted).toEqual([]);
    expect(workspace.files.info(pasted)).toBeDefined();
  });

  it('keeps a file in a page in the trash, until the trash is emptied', () => {
    const trashed = store('trashed');
    const page = pageWith(trashed);
    workspace.pages.delete(page);
    expect(archived()).toEqual([]);
    workspace.pages.trash.empty([page]);
    expect(archived()).toEqual([trashed]);
  });

  it('keeps a file in a task description', () => {
    const attached = store('attached');
    const task = workspace.tasks.create('With a picture');
    const doc = new Y.Doc();
    doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, [image(attached)]);
    workspace.tasks.applyUpdate(task.id, Y.encodeStateAsUpdate(doc));
    expect(archived()).toEqual([]);
  });

  it('keeps a file only an undo record of the assistant holds', () => {
    const undone = store('undone');
    const doc = new Y.Doc();
    doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, [image(undone)]);
    // The Yjs update that would put the image back, in base64 as stored.
    const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
    const at = new Date().toISOString();
    const { db } = database;
    db.insert(conversations)
      .values({ id: 'c1', title: 'Chat', createdAt: at, updatedAt: at })
      .run();
    const [message] = db
      .insert(conversationMessages)
      .values({ conversationId: 'c1', role: 'assistant', text: 'Done', at })
      .returning()
      .all();
    db.insert(replyChanges)
      .values({
        messageId: message!.id,
        kind: 'page-edited',
        ref: '{}',
        summary: 'Removed a picture',
        undo: JSON.stringify({ kind: 'page-edited', update }),
      })
      .run();
    expect(archived()).toEqual([]);
  });

  it('drops link previews nobody fetched for 30 days, and their images with them', () => {
    const stale = store('stale');
    const fresh = store('fresh');
    const preview = (url: string, id: string, fetchedAt: string) =>
      database.db
        .insert(linkPreviews)
        .values({
          url,
          preview: JSON.stringify({ url, image: id }),
          fetchedAt,
        })
        .run();
    preview('https://old.example', stale, '2020-01-01T00:00:00.000Z');
    preview('https://new.example', fresh, new Date().toISOString());
    expect(archived()).toEqual([stale]);
  });
});

describe('Delete forever', () => {
  it('removes the bytes and gives the space back', () => {
    // Random bytes, so the file can't shrink by compression tricks.
    const marker = 'ARIADNE-GONE-GONE-MARKER';
    const big = workspace.files.store(
      Uint8Array.from([
        ...PNG_HEAD,
        ...Buffer.from(marker),
        ...randomBytes(4 * 1024 * 1024),
      ]),
    ).id;
    const page = pageWith(big);
    workspace.pages.delete(page);
    workspace.pages.trash.empty([page]);
    database.db.$client.pragma('wal_checkpoint(TRUNCATE)');
    const path = join(folder, 'workspace.sqlite');
    const before = statSync(path).size;

    expect(archive.deleteForever([big])).toEqual({
      deleted: [big],
      compacted: true,
    });
    expect(workspace.files.info(big)).toBeUndefined();
    expect(archived()).toEqual([]);
    expect(statSync(path).size).toBeLessThan(before - 4 * 1024 * 1024);
    database.close();
    for (const file of [path, `${path}-wal`]) {
      const bytes = (() => {
        try {
          return readFileSync(file);
        } catch {
          return Buffer.alloc(0);
        }
      })();
      expect(bytes.includes(marker)).toBe(false);
    }
    open();
  });

  it('keeps a file a page took back since the archive was listed', () => {
    const back = store('back');
    const gone = store('gone');
    // Both made in the same millisecond: the list then orders them by their
    // random ids, so only which files it holds is fixed.
    expect(new Set(archived())).toEqual(new Set([gone, back]));
    pageWith(back);
    expect(archive.deleteForever([back, gone]).deleted).toEqual([gone]);
    expect(workspace.files.info(back)).toBeDefined();
  });

  it('refuses while a backup or restore is running', () => {
    const waiting = store('waiting');
    backingUp = true;
    expect(() => archive.deleteForever([waiting])).toThrow(/backup is running/);
    expect(workspace.files.info(waiting)).toBeDefined();
    backingUp = false;
    expect(archive.deleteForever([waiting]).deleted).toEqual([waiting]);
  });

  it('skips ids it does not know', () => {
    const real = store('real');
    expect(
      archive.deleteForever(['00000000-0000-4000-8000-000000000000', real])
        .deleted,
    ).toEqual([real]);
  });
});
