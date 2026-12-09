import { PAGE_CONTENT_FIELD, PageId, type PageRef } from '@ariadne/contracts';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';

/** Bumped when the way links are read from pages changes, to rebuild them. */
const LINK_INDEX_VERSION = '1';
const LINK_INDEX_KEY = 'links.version';

/** Name of the Tiptap node for a link to another page. */
export const PAGE_LINK_NODE = 'pageLink';

/** The pages a document links to, in order of first appearance. */
export function linkTargets(doc: Y.Doc): string[] {
  const targets = new Set<string>();
  const walk = (node: Y.XmlElement | Y.XmlFragment): void => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === PAGE_LINK_NODE) {
        const id = child.getAttribute('pageId') as unknown;
        if (PageId.safeParse(id).success) targets.add(id as string);
      } else {
        walk(child);
      }
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return [...targets];
}

/**
 * Keeps the `page_links` table in step with the page-link chips in each page,
 * for backlinks.
 */
export class PageLinkIndex {
  #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.#rebuildIfStale();
  }

  /**
   * Stores the links in a page. Call inside the transaction that saved it.
   * Returns the pages that gained or lost a link from it.
   */
  index(id: string, doc: Y.Doc): string[] {
    const sqlite = this.#db.$client;
    const before = new Set(
      (
        sqlite
          .prepare('SELECT target_id AS id FROM page_links WHERE source_id = ?')
          .all(id) as { id: string }[]
      ).map((row) => row.id),
    );
    // A page linking to itself is no backlink worth showing.
    const after = new Set(linkTargets(doc).filter((target) => target !== id));
    const added = [...after].filter((target) => !before.has(target));
    const removed = [...before].filter((target) => !after.has(target));
    const insert = sqlite.prepare(
      'INSERT INTO page_links (source_id, target_id) VALUES (?, ?)',
    );
    const remove = sqlite.prepare(
      'DELETE FROM page_links WHERE source_id = ? AND target_id = ?',
    );
    for (const target of added) insert.run(id, target);
    for (const target of removed) remove.run(id, target);
    return [...added, ...removed];
  }

  /** Pages that link to `id`, by title. */
  backlinks(id: string): PageRef[] {
    return this.#db.$client
      .prepare(
        `SELECT pages.id AS id, pages.title AS title
         FROM page_links JOIN pages ON pages.id = page_links.source_id
         WHERE page_links.target_id = ?
         ORDER BY pages.title COLLATE NOCASE, pages.id`,
      )
      .all(id) as PageRef[];
  }

  /** Reads every page's links again after an upgrade changed how. */
  #rebuildIfStale(): void {
    const sqlite = this.#db.$client;
    const stored = sqlite
      .prepare('SELECT value FROM workspace_meta WHERE key = ?')
      .get(LINK_INDEX_KEY) as { value: string } | undefined;
    if (stored?.value === LINK_INDEX_VERSION) return;
    sqlite.transaction(() => {
      sqlite.prepare('DELETE FROM page_links').run();
      // One document in memory at a time.
      const ids = sqlite
        .prepare('SELECT page_id AS id FROM page_docs')
        .all() as { id: string }[];
      const read = sqlite.prepare(
        'SELECT state FROM page_docs WHERE page_id = ?',
      );
      for (const { id } of ids) {
        const { state } = read.get(id) as { state: Buffer };
        const doc = new Y.Doc();
        Y.applyUpdate(doc, new Uint8Array(state));
        this.index(id, doc);
        doc.destroy();
      }
      sqlite
        .prepare(
          `INSERT INTO workspace_meta (key, value) VALUES (?, ?)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        )
        .run(LINK_INDEX_KEY, LINK_INDEX_VERSION);
    })();
  }
}
