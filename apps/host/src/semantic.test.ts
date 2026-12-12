import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import type { Embedder } from './embeddings.ts';
import { PageStore } from './pages.ts';
import { readItem } from './semantic-rows.ts';
import { SemanticIndex } from './semantic.ts';
import { TaskStore } from './tasks/store.ts';

// Counts which items the index reads, to check a start skips unchanged ones.
vi.mock('./semantic-rows.ts', async (importOriginal) => {
  const rows = await importOriginal<typeof import('./semantic-rows.ts')>();
  return { ...rows, readItem: vi.fn(rows.readItem) };
});
const reads = vi.mocked(readItem);

/**
 * Stands in for the model: words about the same topic land on the same axis,
 * so "enemy spawning" is close to "wave generation" without sharing a word.
 */
const TOPICS: Record<string, number> = {
  enemy: 0,
  spawning: 0,
  wave: 0,
  waves: 0,
  generation: 0,
  monsters: 0,
  golfgeneratie: 0,
  groceries: 1,
  milk: 1,
  bread: 1,
  shopping: 1,
  taxes: 2,
  tax: 2,
  receipts: 2,
};

class TopicEmbedder implements Embedder {
  readonly dimensions = 4;
  calls: string[][] = [];
  fail = false;
  /** Runs while the model works on a batch. */
  during: (() => void) | undefined;
  readonly id: string;
  constructor(id = 'topics') {
    this.id = id;
  }

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    if (this.fail) throw new Error('no model');
    this.calls.push([...texts]);
    this.during?.();
    return texts.map((text) => {
      const vector = new Float32Array(this.dimensions);
      for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
        vector[TOPICS[word] ?? 3]! += 1;
      }
      const length = Math.hypot(...vector) || 1;
      return vector.map((value) => value / length);
    });
  }
}

function setText(pages: PageStore, id: string, ...texts: string[]): void {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  const before = Y.encodeStateVector(doc);
  const fragment = doc.getXmlFragment('content');
  fragment.delete(0, fragment.length);
  for (const text of texts) {
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText(text)]);
    fragment.push([paragraph]);
  }
  pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before));
}

let opened: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let embedder: TopicEmbedder;
let index: SemanticIndex;

function start(model = embedder, options = {}) {
  index = new SemanticIndex(opened.db, model, {
    delayMs: 5,
    startMs: 0,
    ...options,
  });
  index.follow(pages, tasks);
  return index;
}

beforeEach(() => {
  opened = openDatabase(':memory:');
  pages = new PageStore(opened.db);
  tasks = new TaskStore(opened.db);
  embedder = new TopicEmbedder();
  reads.mockClear();
});

afterEach(async () => {
  await index?.close();
  opened.close();
});

describe('SemanticIndex', () => {
  it('finds a page by meaning, not by its words', async () => {
    const waves = pages.create(null, 'Combat design');
    setText(
      pages,
      waves.id,
      'Wave generation: each round brings more monsters.',
    );
    const food = pages.create(null, 'Shopping');
    setText(pages, food.id, 'Milk and bread');
    start();
    await index.idle();

    const hits = await index.search('enemy spawning');
    expect(hits.map((hit) => hit.id)).toEqual([waves.id]);
    expect(hits[0]).toMatchObject({
      kind: 'page',
      title: 'Combat design',
      snippet: 'Wave generation: each round brings more monsters.',
    });
  });

  it('returns only the items a filter keeps', async () => {
    const mine = pages.create(null, 'Wave design');
    setText(pages, mine.id, 'Waves of monsters');
    const other = pages.create(null, 'Enemy spawning');
    setText(pages, other.id, 'Enemy spawning rules');
    start();
    await index.idle();

    expect(await index.search('enemy spawning', 1)).toHaveLength(1);
    const hits = await index.search(
      'enemy spawning',
      1,
      (kind, id) => kind === 'page' && id === mine.id,
    );
    expect(hits.map((hit) => hit.id)).toEqual([mine.id]);
  });

  it('finds tasks with their key', async () => {
    const task = tasks.create('Gather receipts');
    start();
    await index.idle();

    const [hit] = await index.search('taxes');
    expect(hit).toMatchObject({ kind: 'task', id: task.id, key: task.key });
  });

  it('follows edits, renames and deletions', async () => {
    const page = pages.create(null, 'Notes');
    start();
    await index.idle();
    expect(await index.search('groceries')).toEqual([]);

    setText(pages, page.id, 'Buy milk and bread');
    await index.idle();
    expect((await index.search('groceries')).map((hit) => hit.id)).toEqual([
      page.id,
    ]);

    pages.rename(page.id, 'Taxes');
    await index.idle();
    expect((await index.search('receipts'))[0]?.title).toBe('Taxes');

    pages.delete(page.id);
    await index.idle();
    expect(await index.search('groceries')).toEqual([]);
    const rows = opened.db.$client
      .prepare('SELECT count(*) AS n FROM semantic_chunks')
      .get() as { n: number };
    expect(rows.n).toBe(0);
  });

  it('skips items whose text did not change', async () => {
    const page = pages.create(null, 'Shopping');
    setText(pages, page.id, 'Milk');
    start();
    await index.idle();
    const before = embedder.calls.length;

    index.reconcile();
    setText(pages, page.id, 'Milk');
    await index.idle();
    expect(embedder.calls.length).toBe(before);
  });

  it('waits for a pause in editing before embedding', async () => {
    const page = pages.create(null, 'Shopping');
    start(embedder, { delayMs: 50 });
    await index.idle();
    const before = embedder.calls.length;
    vi.useFakeTimers();
    try {
      setText(pages, page.id, 'Milk');
      vi.advanceTimersByTime(30);
      setText(pages, page.id, 'Milk and bread');
      vi.advanceTimersByTime(30);
      expect(embedder.calls.length).toBe(before);
    } finally {
      vi.useRealTimers();
    }
    await index.idle();
    expect(embedder.calls.slice(before)).toEqual([
      ['Shopping\nMilk and bread'],
    ]);
  });

  it('embeds only the passages an edit changed', async () => {
    const page = pages.create(null, 'Notes');
    const long = (word: string) =>
      Array.from({ length: 60 }, () => word).join(' ');
    setText(pages, page.id, long('plans'), long('bread'), long('tax'));
    start();
    await index.idle();
    const before = embedder.calls.length;

    setText(pages, page.id, long('plans'), long('wave'), long('tax'));
    await index.idle();
    expect(embedder.calls.slice(before)).toEqual([[`Notes\n${long('wave')}`]]);
    expect((await index.search('enemy'))[0]?.id).toBe(page.id);
    expect(await index.search('groceries')).toEqual([]);
  });

  it('still finds short pages next to a long page on the same topic', async () => {
    const long = pages.create(null, 'Combat');
    const passages = Array.from({ length: 30 }, (_, i) =>
      Array.from({ length: 60 }, () => (i % 2 ? 'wave' : 'monsters')).join(' '),
    );
    setText(pages, long.id, ...passages);
    const short = pages.create(null, 'Spawning');
    setText(pages, short.id, 'Enemy waves and other notes about life');
    start();
    await index.idle();

    const ids = (await index.search('enemy spawning', 2)).map((hit) => hit.id);
    expect(ids).toEqual([long.id, short.id]);
  });

  it('says how far it is', async () => {
    pages.create(null, 'Shopping');
    embedder.fail = true;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    start(embedder, { retryMs: 60_000 });
    expect(index.state).toBe('preparing');
    await index.idle();
    expect(index.state).toBe('failed');
    error.mockRestore();
    await index.close();

    embedder.fail = false;
    start();
    await index.idle();
    expect(index.state).toBe('ready');
    await index.close();
    expect(index.state).toBe('off');
  });

  it('embeds everything again when the model changes', async () => {
    const page = pages.create(null, 'Shopping');
    start();
    await index.idle();
    await index.close();

    const other = new TopicEmbedder('other');
    start(other);
    await index.idle();
    expect(other.calls.flat()).toContain('Shopping');
    expect((await index.search('milk'))[0]?.id).toBe(page.id);
  });

  it('finds nothing until the model works, then catches up', async () => {
    pages.create(null, 'Shopping');
    embedder.fail = true;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    start(embedder, { retryMs: 10 });
    await index.idle();
    expect(await index.search('milk')).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();

    embedder.fail = false;
    await vi.waitFor(async () => {
      expect(await index.search('milk')).toHaveLength(1);
    });
  });

  it('ignores an empty query', async () => {
    start();
    await index.idle();
    expect(await index.search('  ')).toEqual([]);
  });

  it('writes nothing once closed', async () => {
    const page = pages.create(null, 'Shopping');
    start();
    await index.idle();
    await index.close();
    setText(pages, page.id, 'Milk');
    expect(await index.search('milk')).toEqual([]);
  });

  it('reads again at start only what changed while it was off', async () => {
    const kept = pages.create(null, 'Shopping');
    setText(pages, kept.id, 'Milk');
    const edited = pages.create(null, 'Notes');
    const renamed = tasks.create('Gather receipts');
    const described = tasks.create('Errands');
    const removed = pages.create(null, 'Old');
    start();
    await index.idle();
    await index.close();

    setText(pages, edited.id, 'Enemy waves');
    tasks.rename(renamed.id, 'File taxes');
    tasks.writeDescription(described.id, (doc) => {
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.insert(0, [new Y.XmlText('Monsters')]);
      doc.getXmlFragment('content').push([paragraph]);
    });
    pages.delete(removed.id);
    const added = pages.create(null, 'Plans');
    reads.mockClear();
    embedder.calls = [];
    start();
    await index.idle();

    const read = reads.mock.calls.map(([, , id]) => id);
    expect(read.sort()).toEqual(
      [edited.id, renamed.id, described.id, added.id].sort(),
    );
    expect(embedder.calls.flat()).not.toContain('Shopping\nMilk');
    expect((await index.search('enemy'))[0]?.id).toBe(edited.id);
    expect((await index.search('milk'))[0]?.id).toBe(kept.id);
    const stale = opened.db.$client
      .prepare('SELECT count(*) AS n FROM semantic_items WHERE stale = 1')
      .get() as { n: number };
    expect(stale.n).toBe(0);
  });

  it('reads an item again at the next start when it changed mid-embedding', async () => {
    const page = pages.create(null, 'Notes');
    setText(pages, page.id, 'Milk');
    // Not following edits: only the stale mark remembers this one.
    index = new SemanticIndex(opened.db, embedder, { startMs: 0 });
    embedder.during = () => {
      // After the model loaded, while it embeds the page.
      if (embedder.calls.length < 2) return;
      embedder.during = undefined;
      setText(pages, page.id, 'Enemy waves');
    };
    await index.idle();
    await index.close();

    reads.mockClear();
    start();
    await index.idle();
    expect(reads.mock.calls.map(([, , id]) => id)).toEqual([page.id]);
    expect((await index.search('enemy'))[0]?.id).toBe(page.id);
  });

  it('starts without reading 20,000 unchanged pages and tasks', async () => {
    const sqlite = opened.db.$client;
    const empty = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()));
    // A workspace indexed on an earlier run, seeded faster than the stores.
    sqlite.transaction(() => {
      sqlite
        .prepare(
          "INSERT INTO workspace_meta (key, value) VALUES ('semantic.model', ?)",
        )
        .run(`${embedder.id}:${embedder.dimensions}`);
      const page = sqlite.prepare(
        `INSERT INTO pages (id, title, position) VALUES (?, ?, ?)`,
      );
      const task = sqlite.prepare(
        `INSERT INTO tasks (id, number, title, status, position, created_at, updated_at)
         VALUES (?, ?, ?, 'todo', ?, '2026-01-01', '2026-01-01')`,
      );
      const doc = (table: string) =>
        sqlite.prepare(`INSERT INTO ${table} VALUES (?, ?)`);
      const pageDoc = doc('page_docs');
      const taskDoc = doc('task_docs');
      const item = sqlite.prepare(
        `INSERT INTO semantic_items (kind, item_id, title, hash, stale)
         VALUES (?, ?, ?, 'seeded', 0)`,
      );
      for (let i = 0; i < 10_000; i++) {
        page.run(`p${i}`, `Page ${i}`, i);
        pageDoc.run(`p${i}`, empty);
        item.run('page', `p${i}`, `Page ${i}`);
        task.run(`t${i}`, i + 1, `Task ${i}`, i);
        taskDoc.run(`t${i}`, empty);
        item.run('task', `t${i}`, `Task ${i}`);
      }
    })();

    const started = performance.now();
    start();
    await index.idle();
    // eslint-disable-next-line no-restricted-syntax -- a first pass runs once; `reads` is the real check, this budget only catches a pass that hashes every item
    expect(performance.now() - started).toBeLessThan(1000);
    expect(reads).not.toHaveBeenCalled();
    expect(embedder.calls).toEqual([['ready']]);
  });

  it('answers other work between items on its first pass', async () => {
    for (let i = 0; i < 300; i++) {
      const page = pages.create(null, `Page ${i}`);
      setText(pages, page.id, ...Array.from({ length: 50 }, () => 'Milk'));
    }
    start();
    await index.idle();
    await index.close();
    opened.db.$client.prepare('UPDATE semantic_items SET stale = 1').run();
    reads.mockClear();

    start();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    await index.idle();
    clearInterval(timer);
    expect(reads).toHaveBeenCalledTimes(300);
    // Timers ran during the pass, not only once at its end.
    expect(ticks).toBeGreaterThan(10);
  });

  it('waits after the host starts before its first pass', async () => {
    vi.useFakeTimers();
    try {
      pages.create(null, 'Shopping');
      start(embedder, { startMs: 5000 });
      await vi.advanceTimersByTimeAsync(4000);
      expect(embedder.calls).toEqual([]);
      await vi.advanceTimersByTimeAsync(1500);
      expect(embedder.calls[0]).toEqual(['ready']);
    } finally {
      vi.useRealTimers();
    }
  });
});
