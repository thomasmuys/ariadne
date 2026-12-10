import {
  MATCH_END,
  MATCH_START,
  type MeaningHit,
  type MeaningResult,
} from '@ariadne/contracts';
import { createHash } from 'node:crypto';
import * as sqliteVec from 'sqlite-vec';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';
import type { Embedder } from './embeddings.ts';
import type { PageStore } from './pages.ts';
import type { TaskStore } from './tasks.ts';
import { pageText } from './search.ts';

type Kind = 'page' | 'task';

/** How far search by meaning is, for telling the user. */
export type SemanticState = MeaningResult['state'];

interface Dirty {
  kind: Kind;
  id: string;
  /** Not indexed before this time, so a page is not embedded mid-typing. */
  due: number;
}

/** Longest wait between tries after the model failed. */
const MAX_RETRY_MS = 30 * 60_000;

/** Most words in one passage. The local model reads about 128 tokens. */
const CHUNK_WORDS = 60;

/** Most passages kept for one page, about 6,000 words. */
const MAX_CHUNKS = 100;

/** Passages embedded in one call to the model. */
const BATCH = 16;

/**
 * Lowest score that still counts as related. The local model gives unrelated
 * text below 0.16 and a match in other words 0.29 to 0.55.
 */
export const DEFAULT_MIN_SCORE = 0.25;

/** Most passages one search looks at; sqlite-vec allows up to 4096. */
const MAX_K = 4096;

/** Longest snippet returned with a hit. */
const SNIPPET_CHARS = 160;

const MODEL_KEY = 'semantic.model';

/** Longest `close` waits for a running pass. */
const CLOSE_WAIT_MS = 1000;

/**
 * Splits an item's text into passages of about `CHUNK_WORDS` words, keeping
 * lines together where they fit. Each passage starts with the title, so a
 * passage deep in a page still knows what the page is about.
 */
export function chunkText(
  title: string,
  text: string,
): { embed: string; text: string }[] {
  const pieces: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length > 0) pieces.push(current.join(' '));
    current = [];
  };
  for (const line of text.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const words = line.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    if (current.length + words.length > CHUNK_WORDS) flush();
    for (let i = 0; i < words.length; i += CHUNK_WORDS) {
      const part = words.slice(i, i + CHUNK_WORDS);
      if (current.length + part.length > CHUNK_WORDS) flush();
      current.push(...part);
    }
    if (pieces.length >= MAX_CHUNKS) break;
  }
  flush();
  const heading = title.replace(/\s+/g, ' ').trim();
  if (pieces.length === 0) {
    return heading ? [{ embed: heading, text: '' }] : [];
  }
  return pieces.slice(0, MAX_CHUNKS).map((piece) => ({
    embed: heading ? `${heading}\n${piece}` : piece,
    text: piece,
  }));
}

function snippet(raw: string): string {
  // Clients read these as match markers; a meaning hit marks no words.
  const text = raw.split(MATCH_START).join('').split(MATCH_END).join('');
  return text.length > SNIPPET_CHARS
    ? `${text.slice(0, SNIPPET_CHARS - 1).trimEnd()}…`
    : text;
}

const keyOf = (kind: Kind, id: string) => `${kind}:${id}`;

export interface SemanticIndexOptions {
  /** How long after a change the index catches up. */
  delayMs?: number;
  /** How long to wait before trying again after the model failed. */
  retryMs?: number;
  /** Lowest score a hit needs. */
  minScore?: number;
}

/**
 * Search by meaning over pages and tasks. Embeds their text in the background
 * with `embedder` and keeps the vectors in a sqlite-vec table, one per
 * passage. Callers report changes with `touch` and `reconcile`; the index
 * catches up a moment later, one item at a time, so it never holds up edits.
 */
export class SemanticIndex {
  #db: WorkspaceDb;
  #embedder: Embedder;
  #delayMs: number;
  #retryMs: number;
  #minScore: number;
  /** False when sqlite-vec could not load: search by meaning is then off. */
  #enabled = false;
  /** True once the model has loaded, so a search does not wait for it. */
  #modelReady = false;
  #dirty = new Map<string, Dirty>();
  /** Compare titles and look for new and deleted items on the next pass. */
  #reconcile = true;
  /** The first pass checks every item's text, in case it changed while off. */
  #checkAll = true;
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;
  #closed = false;
  #failing = false;
  /** Waiting to try again after a failure; changes do not hurry it. */
  #retrying = false;
  /** Wait before the next try; doubles after each failure. */
  #retryDelay: number;

  constructor(
    db: WorkspaceDb,
    embedder: Embedder,
    {
      delayMs = 1500,
      retryMs = 60_000,
      minScore = DEFAULT_MIN_SCORE,
    }: SemanticIndexOptions = {},
  ) {
    this.#db = db;
    this.#embedder = embedder;
    this.#delayMs = delayMs;
    this.#retryMs = retryMs;
    this.#retryDelay = retryMs;
    this.#minScore = minScore;
    try {
      sqliteVec.load(db.$client);
      this.#prepareTable();
      this.#enabled = true;
    } catch (error) {
      console.error(
        '[host] search by meaning is off: sqlite-vec failed',
        error,
      );
      return;
    }
    this.#schedule(0);
  }

  /** Keeps the index in step with changes to pages and tasks. */
  follow(pages: PageStore, tasks: TaskStore): void {
    pages.onChange((change) => {
      if (change.kind === 'update') this.touch('page', change.id);
      else if (change.kind === 'tree') this.reconcile();
    });
    tasks.onChange((change) => {
      if (change.kind === 'description') this.touch('task', change.id);
      else this.reconcile();
    });
  }

  /** The item's text or title changed. */
  touch(kind: Kind, id: string): void {
    if (!this.#enabled || this.#closed) return;
    // Waits for a pause in editing, so a page is not embedded per keystroke.
    this.#dirty.set(keyOf(kind, id), {
      kind,
      id,
      due: Date.now() + this.#delayMs,
    });
    this.#schedule(this.#delayMs);
  }

  /** Items were added, renamed or deleted. */
  reconcile(): void {
    if (!this.#enabled || this.#closed) return;
    this.#reconcile = true;
    this.#schedule(this.#delayMs);
  }

  /**
   * Resolves once nothing is waiting to be indexed, or a pass failed and is
   * waiting to try again. For tests.
   */
  async idle(): Promise<void> {
    while (!this.#retrying && (this.#timer !== undefined || this.#running)) {
      if (this.#running) {
        await this.#running;
        continue;
      }
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#start();
      await this.#running;
      // Items still waiting for a pause: give the clock a moment.
      if (this.#timer !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    }
  }

  /** How far the index is: shown while Related results may be missing. */
  get state(): SemanticState {
    if (!this.#enabled || this.#closed) return 'off';
    if (this.#failing) return 'failed';
    if (!this.#modelReady) return 'preparing';
    return this.#dirty.size > 0 || this.#reconcile ? 'indexing' : 'ready';
  }

  /**
   * Pages and tasks close in meaning to `query`, best first. With `keep`,
   * only the items it accepts count.
   */
  async search(
    query: string,
    limit = 10,
    keep?: MeaningFilter,
  ): Promise<MeaningHit[]> {
    const text = query.replace(/\s+/g, ' ').trim();
    if (!text || !this.#enabled || !this.#modelReady || this.#closed) return [];
    const [vector] = await this.#embedder.embed([text]);
    if (!vector || this.#closed) return [];
    const sqlite = this.#db.$client;
    const nearest = sqlite.prepare(
      `SELECT v.distance, c.kind, c.item_id AS itemId, c.text
       FROM semantic_vectors v JOIN semantic_chunks c ON c.id = v.rowid
       WHERE v.embedding MATCH ? AND k = ?
       ORDER BY v.distance`,
    );
    const bytes = Buffer.from(
      vector.buffer,
      vector.byteOffset,
      vector.byteLength,
    );
    // The best passage of each item stands for it. One long page can fill
    // the nearest passages alone, so look further until enough items show.
    const best = new Map<
      string,
      { kind: Kind; itemId: string; text: string; score: number }
    >();
    for (let k = limit * 8; ; k *= 4) {
      const near = nearest.all(bytes, Math.min(k, MAX_K)) as {
        distance: number;
        kind: Kind;
        itemId: string;
        text: string;
      }[];
      best.clear();
      let tooFar = false;
      for (const row of near) {
        const score = 1 - row.distance;
        if (score < this.#minScore) {
          tooFar = true;
          break;
        }
        const key = keyOf(row.kind, row.itemId);
        if (best.has(key) || (keep && !keep(row.kind, row.itemId))) continue;
        best.set(key, { ...row, score });
      }
      if (tooFar || best.size >= limit || near.length < k || k >= MAX_K) {
        break;
      }
    }
    const pageTitle = sqlite.prepare(
      'SELECT title FROM pages WHERE id = ? AND trashed_at IS NULL',
    );
    const task = sqlite.prepare('SELECT number, title FROM tasks WHERE id = ?');
    const hits: MeaningHit[] = [];
    for (const hit of best.values()) {
      if (hits.length >= limit) break;
      const score = Math.round(hit.score * 1000) / 1000;
      if (hit.kind === 'page') {
        const row = pageTitle.get(hit.itemId) as { title: string } | undefined;
        if (!row) continue;
        hits.push({
          kind: 'page',
          id: hit.itemId,
          title: row.title,
          snippet: snippet(hit.text),
          score,
        });
      } else {
        const row = task.get(hit.itemId) as
          { number: number; title: string } | undefined;
        if (!row) continue;
        hits.push({
          kind: 'task',
          id: hit.itemId,
          key: `T-${row.number}`,
          title: row.title,
          snippet: snippet(hit.text),
          score,
        });
      }
    }
    return hits;
  }

  /**
   * Stops indexing. Waits a moment for a running pass, which writes nothing
   * once closed, but never for a model download.
   */
  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.#running,
      new Promise((resolve) => {
        timer = setTimeout(resolve, CLOSE_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    await this.#embedder.dispose?.().catch(() => {});
  }

  /** Creates the vector table, or starts over when the model changed. */
  #prepareTable(): void {
    const sqlite = this.#db.$client;
    const stored = sqlite
      .prepare('SELECT value FROM workspace_meta WHERE key = ?')
      .get(MODEL_KEY) as { value: string } | undefined;
    const model = `${this.#embedder.id}:${this.#embedder.dimensions}`;
    sqlite.transaction(() => {
      if (stored?.value !== model) {
        sqlite.exec('DROP TABLE IF EXISTS semantic_vectors');
        sqlite.exec('DELETE FROM semantic_chunks');
        sqlite.exec('DELETE FROM semantic_items');
        sqlite
          .prepare(
            `INSERT INTO workspace_meta (key, value) VALUES (?, ?)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
          )
          .run(MODEL_KEY, model);
      }
      // Unit vectors, so cosine distance is 1 minus the similarity.
      sqlite.exec(
        `CREATE VIRTUAL TABLE IF NOT EXISTS semantic_vectors USING vec0(
           embedding float[${this.#embedder.dimensions}] distance_metric=cosine
         )`,
      );
    })();
  }

  #schedule(delay: number): void {
    // A pass that is running picks up new work when it ends.
    if (this.#closed || this.#retrying || this.#running) return;
    if (this.#timer !== undefined) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#start();
    }, delay);
    this.#timer.unref?.();
  }

  #start(): void {
    if (this.#running || this.#closed) return;
    this.#running = this.#pass()
      .then(
        () => {
          this.#failing = false;
          this.#retryDelay = this.#retryMs;
          return false;
        },
        (error: unknown) => {
          if (!this.#failing && !this.#closed) {
            console.error('[host] search by meaning could not index', error);
          }
          this.#failing = true;
          return true;
        },
      )
      .then((failed) => {
        this.#running = undefined;
        if (this.#closed) return;
        if (!failed) this.#retrying = false;
        if (failed) {
          this.#retrying = true;
          this.#timer = setTimeout(() => {
            this.#timer = undefined;
            this.#retrying = false;
            this.#start();
          }, this.#retryDelay);
          this.#timer.unref?.();
          // A model download that fails is not tried every minute forever.
          this.#retryDelay = Math.min(this.#retryDelay * 2, MAX_RETRY_MS);
        } else if (this.#reconcile) {
          this.#schedule(0);
        } else if (this.#dirty.size > 0) {
          const due = Math.min(
            ...[...this.#dirty.values()].map((item) => item.due),
          );
          this.#schedule(Math.max(0, due - Date.now()));
        }
      });
  }

  /** Brings the index up to date with what is in the workspace. */
  async #pass(): Promise<void> {
    if (!this.#modelReady) {
      // Loads (and the first time downloads) the model before anything else.
      await this.#embedder.embed(['ready']);
      this.#modelReady = true;
    }
    if (this.#closed) return;
    if (this.#reconcile) {
      this.#reconcile = false;
      this.#findChanges();
    }
    while (!this.#closed) {
      // Items still being edited wait; the next pass takes them.
      const now = Date.now();
      const next = [...this.#dirty].find(([, item]) => item.due <= now);
      if (!next) break;
      const [key, item] = next;
      this.#dirty.delete(key);
      try {
        await this.#index(item.kind, item.id);
      } catch (error) {
        // Tried again on the next pass.
        if (!this.#dirty.has(key)) this.#dirty.set(key, item);
        throw error;
      }
    }
  }

  /**
   * Marks new and renamed items dirty and drops deleted ones. On the first
   * pass every item is marked, so text changed while the index was off is
   * seen too.
   */
  #findChanges(): void {
    const sqlite = this.#db.$client;
    const stored = new Map(
      (
        sqlite
          .prepare('SELECT kind, item_id AS id, title FROM semantic_items')
          .all() as { kind: Kind; id: string; title: string }[]
      ).map((row) => [keyOf(row.kind, row.id), row]),
    );
    const current = [
      ...(
        sqlite
          .prepare('SELECT id, title FROM pages WHERE trashed_at IS NULL')
          .all() as {
          id: string;
          title: string;
        }[]
      ).map((row) => ({ kind: 'page' as const, ...row })),
      ...(
        sqlite.prepare('SELECT id, title FROM tasks').all() as {
          id: string;
          title: string;
        }[]
      ).map((row) => ({ kind: 'task' as const, ...row })),
    ];
    for (const item of current) {
      const key = keyOf(item.kind, item.id);
      const known = stored.get(key);
      stored.delete(key);
      if (this.#checkAll || !known || known.title !== item.title) {
        this.#dirty.set(key, {
          kind: item.kind,
          id: item.id,
          due: this.#dirty.get(key)?.due ?? 0,
        });
      }
    }
    this.#checkAll = false;
    // What is left was deleted.
    if (stored.size > 0) {
      sqlite.transaction(() => {
        for (const item of stored.values()) this.#remove(item.kind, item.id);
      })();
    }
  }

  /** Embeds one item again if its title or text changed. */
  async #index(kind: Kind, id: string): Promise<void> {
    const source = this.#read(kind, id);
    const sqlite = this.#db.$client;
    if (!source) {
      sqlite.transaction(() => this.#remove(kind, id))();
      return;
    }
    const hash = createHash('sha256')
      .update(`${source.title}\n${source.text}`)
      .digest('hex');
    const stored = sqlite
      .prepare(
        'SELECT hash, title FROM semantic_items WHERE kind = ? AND item_id = ?',
      )
      .get(kind, id) as { hash: string; title: string } | undefined;
    if (stored?.hash === hash) return;
    const chunks = chunkText(source.title, source.text);
    // Passages that did not change keep their vectors, so a one-word edit
    // embeds one passage, not the whole page. Every passage starts with the
    // title, so a new title embeds them all.
    const known =
      stored?.title === source.title ? this.#vectors(kind, id) : new Map();
    const vectors: (Float32Array | undefined)[] = chunks.map((chunk) =>
      known.get(chunk.text),
    );
    const missing = chunks.flatMap((chunk, i) => (vectors[i] ? [] : [i]));
    for (let start = 0; start < missing.length; start += BATCH) {
      const batch = missing.slice(start, start + BATCH);
      const made = await this.#embedder.embed(
        batch.map((i) => chunks[i]!.embed),
      );
      batch.forEach((i, j) => {
        vectors[i] = made[j];
      });
      if (this.#closed) return;
    }
    // The item may have changed or gone while the model ran. A change marks
    // it dirty again; a deletion is caught here.
    sqlite.transaction(() => {
      if (!this.#exists(kind, id)) {
        this.#remove(kind, id);
        return;
      }
      this.#remove(kind, id);
      const addChunk = sqlite.prepare(
        'INSERT INTO semantic_chunks (kind, item_id, text) VALUES (?, ?, ?)',
      );
      const addVector = sqlite.prepare(
        'INSERT INTO semantic_vectors (rowid, embedding) VALUES (?, ?)',
      );
      chunks.forEach((chunk, i) => {
        const vector = vectors[i];
        if (!vector) return;
        const { lastInsertRowid } = addChunk.run(kind, id, chunk.text);
        addVector.run(
          BigInt(lastInsertRowid),
          Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength),
        );
      });
      sqlite
        .prepare(
          `INSERT INTO semantic_items (kind, item_id, title, hash) VALUES (?, ?, ?, ?)`,
        )
        .run(kind, id, source.title, hash);
    })();
  }

  /** The stored vectors of an item's passages, by passage text. */
  #vectors(kind: Kind, id: string): Map<string, Float32Array> {
    const rows = this.#db.$client
      .prepare(
        `SELECT c.text, v.embedding FROM semantic_chunks c
         JOIN semantic_vectors v ON v.rowid = c.id
         WHERE c.kind = ? AND c.item_id = ?`,
      )
      .all(kind, id) as { text: string; embedding: Buffer }[];
    return new Map(
      rows.map((row) => [
        row.text,
        // A copy: the buffer belongs to SQLite's row.
        new Float32Array(
          row.embedding.buffer.slice(
            row.embedding.byteOffset,
            row.embedding.byteOffset + row.embedding.byteLength,
          ),
        ),
      ]),
    );
  }

  #exists(kind: Kind, id: string): boolean {
    return !!this.#db.$client
      .prepare(
        kind === 'page'
          ? 'SELECT 1 FROM pages WHERE id = ? AND trashed_at IS NULL'
          : 'SELECT 1 FROM tasks WHERE id = ?',
      )
      .get(id);
  }

  /** Removes an item's passages and vectors. Call inside a transaction. */
  #remove(kind: Kind, id: string): void {
    const sqlite = this.#db.$client;
    const ids = sqlite
      .prepare('SELECT id FROM semantic_chunks WHERE kind = ? AND item_id = ?')
      .pluck()
      .all(kind, id) as number[];
    // One by rowid: vec0 cannot look up a rowid list from a subquery.
    const removeVector = sqlite.prepare(
      'DELETE FROM semantic_vectors WHERE rowid = ?',
    );
    for (const chunk of ids) removeVector.run(BigInt(chunk));
    sqlite
      .prepare('DELETE FROM semantic_chunks WHERE kind = ? AND item_id = ?')
      .run(kind, id);
    sqlite
      .prepare('DELETE FROM semantic_items WHERE kind = ? AND item_id = ?')
      .run(kind, id);
  }

  /** The item's title and plain text, or undefined when it is gone. */
  #read(kind: Kind, id: string): { title: string; text: string } | undefined {
    const row = this.#db.$client
      .prepare(
        kind === 'page'
          ? `SELECT p.title, d.state FROM pages p
             LEFT JOIN page_docs d ON d.page_id = p.id
             WHERE p.id = ? AND p.trashed_at IS NULL`
          : `SELECT t.title, d.state FROM tasks t
             LEFT JOIN task_docs d ON d.task_id = t.id WHERE t.id = ?`,
      )
      .get(id) as { title: string; state: Buffer | null } | undefined;
    if (!row) return undefined;
    if (!row.state) return { title: row.title, text: '' };
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, new Uint8Array(row.state));
      return { title: row.title, text: pageText(doc) };
    } finally {
      doc.destroy();
    }
  }
}

/** Which pages and tasks a search by meaning may return. */
export type MeaningFilter = (kind: 'page' | 'task', id: string) => boolean;

/** What tools need from the index. */
export interface MeaningSearch {
  search(
    query: string,
    limit?: number,
    keep?: MeaningFilter,
  ): Promise<MeaningHit[]>;
}

/** Hits as a short Markdown list, for agents and the AI panel. */
export function meaningHitsText(hits: readonly MeaningHit[]): string {
  return hits
    .map((hit) => {
      const name =
        hit.kind === 'task'
          ? `Task ${hit.key} ${hit.title || 'Untitled'}`
          : `Page ${hit.title || 'Untitled'}`;
      return `- ${name} (id: ${hit.id})${hit.snippet ? `\n  ${hit.snippet}` : ''}`;
    })
    .join('\n');
}
