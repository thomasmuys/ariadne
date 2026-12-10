import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import type { Embedder } from './embeddings.ts';
import { PageStore } from './pages.ts';
import { chunkText, meaningHitsText, SemanticIndex } from './semantic.ts';
import { TaskStore } from './tasks/store.ts';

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
  constructor(readonly id = 'topics') {}

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    if (this.fail) throw new Error('no model');
    this.calls.push([...texts]);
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
  index = new SemanticIndex(opened.db, model, { delayMs: 5, ...options });
  index.follow(pages, tasks);
  return index;
}

beforeEach(() => {
  opened = openDatabase(':memory:');
  pages = new PageStore(opened.db);
  tasks = new TaskStore(opened.db);
  embedder = new TopicEmbedder();
});

afterEach(async () => {
  await index?.close();
  opened.close();
});

describe('chunkText', () => {
  it('starts every passage with the title', () => {
    expect(chunkText('Combat', 'Waves of monsters\nBoss fight')).toEqual([
      {
        embed: 'Combat\nWaves of monsters Boss fight',
        text: 'Waves of monsters Boss fight',
      },
    ]);
  });

  it('splits long text into passages of about 60 words', () => {
    const line = Array.from({ length: 150 }, (_, i) => `w${i}`).join(' ');
    const chunks = chunkText('', line);
    expect(chunks.map((c) => c.text.split(' ').length)).toEqual([60, 60, 30]);
  });

  it('keeps lines together where they fit', () => {
    const forty = Array.from({ length: 40 }, () => 'a').join(' ');
    expect(chunkText('', `${forty}\n${forty}`)).toHaveLength(2);
  });

  it('indexes a page with only a title by its title', () => {
    expect(chunkText('Tax return', '')).toEqual([
      { embed: 'Tax return', text: '' },
    ]);
    expect(chunkText('', '   ')).toEqual([]);
  });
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
});

describe('meaningHitsText', () => {
  it('lists pages and tasks with ids and passages', () => {
    expect(
      meaningHitsText([
        { kind: 'page', id: 'p1', title: '', snippet: 'Waves', score: 0.5 },
        {
          kind: 'task',
          id: 't1',
          key: 'T-2',
          title: 'Spawn',
          snippet: '',
          score: 0.4,
        },
      ]),
    ).toBe('- Page Untitled (id: p1)\n  Waves\n- Task T-2 Spawn (id: t1)');
  });
});
