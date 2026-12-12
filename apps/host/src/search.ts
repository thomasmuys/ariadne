import {
  MATCH_END,
  MATCH_START,
  MATH_BLOCK_NODE,
  MATH_INLINE_NODE,
  PAGE_CONTENT_FIELD,
  type PageSearchHit,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { rowSearchTexts } from './databases/row-text.ts';
import type { WorkspaceDb } from './db/index.ts';
import { sliced } from './page-rows.ts';
import { scopeTerms, type SearchScope } from './search-scope.ts';
import {
  rankedAfter,
  typedWords,
  widerQuery,
} from './search-terms/near-words.ts';
import { TermList } from './search-terms/term-list.ts';

/**
 * Bumped when the way page text is extracted changes, to rebuild bodies.
 * 3: rows' property text (#935).
 * 4: inline equations stay in their surrounding text (#1256).
 */
const BODY_INDEX_VERSION = '4';
const BODY_INDEX_KEY = 'search.body_version';

const MATH_NODES = new Set([MATH_BLOCK_NODE, MATH_INLINE_NODE]);

/** Nodes that keep their text in attributes; search finds them by it. */
const ATTRIBUTE_TEXT = new Set([...MATH_NODES, 'linkCard']);

/** The searchable text of an equation (its TeX) or a link card. */
function attributeText(node: Y.XmlElement): string {
  if (MATH_NODES.has(node.nodeName)) {
    const latex: unknown = node.getAttribute('latex');
    return typeof latex === 'string' ? latex.trim() : '';
  }
  const parts = ['title', 'description', 'siteName']
    .map((name): unknown => node.getAttribute(name))
    .filter((value): value is string => typeof value === 'string' && !!value);
  const url: unknown = node.getAttribute('url');
  if (typeof url === 'string' && URL.canParse(url)) {
    parts.push(new URL(url).hostname.replace(/^www\./, ''));
  }
  return parts.join(' ');
}

/** The plain text of a page, one line per block. */
export function pageText(doc: Y.Doc): string {
  const lines: string[] = [];
  let line = '';
  const endLine = () => {
    if (line.trim()) lines.push(line);
    line = '';
  };
  const walk = (node: Y.XmlElement | Y.XmlFragment | Y.XmlText): void => {
    if (node instanceof Y.XmlText) {
      const delta = node.toDelta() as { insert?: unknown }[];
      for (const op of delta) {
        if (typeof op.insert === 'string') line += op.insert;
      }
      return;
    }
    if (node instanceof Y.XmlElement && ATTRIBUTE_TEXT.has(node.nodeName)) {
      const text = attributeText(node);
      if (node.nodeName === MATH_INLINE_NODE) {
        line += text;
      } else {
        endLine();
        if (text) lines.push(text);
      }
      return;
    }
    endLine();
    for (const child of node.toArray()) {
      if (
        child instanceof Y.XmlElement ||
        child instanceof Y.XmlText ||
        child instanceof Y.XmlFragment
      ) {
        walk(child);
      }
    }
    endLine();
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return lines.join('\n');
}

/**
 * The plain text of a stored Yjs state, as `pageText` reads it; empty when
 * the state can't be read, so one damaged document can't stop an index.
 */
export function stateText(state: Uint8Array): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return pageText(doc);
  } catch {
    return '';
  } finally {
    doc.destroy();
  }
}

/**
 * Turns what the user typed into an FTS5 query: every word must match, as a
 * word or the start of one. Returns undefined when there is no word.
 */
export function matchQuery(input: string): string | undefined {
  const words = matchWords(input);
  return words.length > 0 ? words.join(' ') : undefined;
}

/**
 * Each word the user typed as an FTS5 query of its own, matching it as a
 * word or the start of one. Quoting each word keeps FTS5 operators and
 * syntax out of user input.
 */
export function matchWords(input: string): string[] {
  return typedWords(input).map((word) => `"${word}"*`);
}

interface HitRow {
  id: string;
  title: string;
  snippet: string;
  /** The matches in a row's property text, when its body has none. */
  values?: string;
  /** The title with its matches marked. */
  marked?: string;
}

/** A hit as search returns it, from what the query read. */
function toHit(row: HitRow): PageSearchHit {
  return {
    id: row.id,
    title: row.title,
    // A row found by a property shows the property's words.
    snippet:
      !row.snippet.includes(MATCH_START) && row.values?.includes(MATCH_START)
        ? row.values
        : row.snippet,
    ...(row.marked?.includes(MATCH_START) ? { titleMatch: row.marked } : {}),
  };
}

/** Full-text search over page titles and text, kept in the `page_search` table. */
export class PageSearch {
  #db: WorkspaceDb;
  #terms: TermList;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.#terms = new TermList(db, 'page_search');
    this.#rebuildBodiesIfStale();
  }

  /** Stores the text of a page. Call inside the transaction that saved it. */
  indexBody(id: string, doc: Y.Doc): void {
    this.#db.$client
      .prepare('UPDATE page_search SET body = ? WHERE page_id = ?')
      .run(pageText(doc), id);
  }

  /**
   * Stores the property text of rows `ids` (#935), which search finds a
   * row by beside its own text; empty for pages that are no rows.
   */
  indexProperties(ids: readonly string[]): void {
    if (ids.length === 0) return;
    // `page_id` has no index (FTS5 can't keep one): one statement per slice
    // reads the table once, where one per row read it for each (#998).
    const write = this.#db.$client.prepare(
      `UPDATE page_search SET properties = ? ->> page_id
       WHERE page_id IN (SELECT key FROM json_each(?))`,
    );
    const texts = rowSearchTexts(this.#db, ids);
    for (const slice of sliced([...texts])) {
      const json = JSON.stringify(Object.fromEntries(slice));
      write.run(json, json);
    }
  }

  /**
   * Pages matching `input`, best first, kept to `scope`'s project and
   * span: pages with every word as typed (or the start of a word), then,
   * when those are fewer than `scope.limit`, pages with the words inside
   * other words or with one typo (`nearTerms`). With no words, the most
   * recently changed pages in scope.
   */
  search(input: string, scope: SearchScope): PageSearchHit[] {
    // Pages in the trash are not found: both queries read `live_pages`.
    if (!input.trim()) {
      const inScope = this.#inScope(scope);
      return this.#db.$client
        .prepare(
          `SELECT id, title, '' AS snippet FROM live_pages
           WHERE 1 = 1 ${inScope.sql}
           ORDER BY updated_at DESC, id LIMIT ?`,
        )
        .all(...inScope.args, scope.limit) as HitRow[];
    }
    const query = matchQuery(input);
    if (!query) return [];
    const exact = this.#matching(query, scope, scope.limit);
    if (exact.length >= scope.limit) return exact;
    const wider = widerQuery(input, this.#terms.current());
    if (!wider) return exact;
    // The wider query finds the exact hits too, wherever they rank.
    const more = this.#matching(wider, scope, scope.limit + exact.length);
    return rankedAfter(exact, more, scope.limit);
  }

  #inScope(scope: SearchScope) {
    return scopeTerms(scope, { project: 'project_id', changed: 'updated_at' });
  }

  /** Up to `limit` pages matching the FTS5 `query`, best first. */
  #matching(query: string, scope: SearchScope, limit: number) {
    const inScope = this.#inScope(scope);
    // Title matches count ten times as much as body or property matches.
    // A lookup per match: `page_id IN (SELECT id FROM live_pages)` built
    // a list of every live page first, about 10 ms of each search (#891).
    const rows = this.#db.$client
      .prepare(
        `SELECT page_id AS id, title,
           snippet(page_search, 2, ?, ?, '…', 12) AS snippet,
           snippet(page_search, 3, ?, ?, '…', 12) AS "values",
           highlight(page_search, 1, ?, ?) AS marked
         FROM page_search
         WHERE page_search MATCH ?
           AND EXISTS (SELECT 1 FROM live_pages
             WHERE id = page_search.page_id ${inScope.sql})
         ORDER BY bm25(page_search, 0, 10, 1, 1)
         LIMIT ?`,
      )
      .all(
        MATCH_START,
        MATCH_END,
        MATCH_START,
        MATCH_END,
        MATCH_START,
        MATCH_END,
        query,
        ...inScope.args,
        limit,
      ) as HitRow[];
    return rows.map(toHit);
  }

  /** Re-extracts every page's text after an upgrade changed how it is done. */
  #rebuildBodiesIfStale(): void {
    const sqlite = this.#db.$client;
    const stored = sqlite
      .prepare('SELECT value FROM workspace_meta WHERE key = ?')
      .get(BODY_INDEX_KEY) as { value: string } | undefined;
    if (stored?.value === BODY_INDEX_VERSION) return;
    sqlite.transaction(() => {
      // One document in memory at a time.
      const ids = sqlite
        .prepare('SELECT page_id AS id FROM page_docs')
        .all() as { id: string }[];
      const read = sqlite.prepare(
        'SELECT state FROM page_docs WHERE page_id = ?',
      );
      const write = sqlite.prepare(
        'UPDATE page_search SET body = ? WHERE page_id = ?',
      );
      for (const { id } of ids) {
        const { state } = read.get(id) as { state: Buffer };
        write.run(stateText(state), id);
      }
      const rows = sqlite
        .prepare('SELECT DISTINCT page_id AS id FROM page_property_values')
        .all() as { id: string }[];
      this.indexProperties(rows.map((row) => row.id));
      sqlite
        .prepare(
          `INSERT INTO workspace_meta (key, value) VALUES (?, ?)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        )
        .run(BODY_INDEX_KEY, BODY_INDEX_VERSION);
    })();
  }
}
