import {
  PAGE_CONTENT_FIELD,
  PageId,
  TaskId,
  type PageRef,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import type { WorkspaceDb } from './db/index.ts';

/** Bumped when the way links are read from pages changes, to rebuild them. */
const LINK_INDEX_VERSION = '2';
const LINK_INDEX_KEY = 'links.version';

/** Name of the Tiptap node for a link to another page. */
export const PAGE_LINK_NODE = 'pageLink';
/** Name of the Tiptap node for a task chip. */
export const TASK_MENTION_NODE = 'taskMention';

/** The ids in a document's chips of one kind, in order of first appearance. */
function chipTargets(
  doc: Y.Doc,
  nodeName: string,
  attribute: string,
  valid: (id: unknown) => boolean,
): string[] {
  const targets = new Set<string>();
  const walk = (node: Y.XmlElement | Y.XmlFragment): void => {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === nodeName) {
        const id = child.getAttribute(attribute) as unknown;
        if (valid(id)) targets.add(id as string);
      } else {
        walk(child);
      }
    }
  };
  walk(doc.getXmlFragment(PAGE_CONTENT_FIELD));
  return [...targets];
}

/** The pages a document links to, in order of first appearance. */
export function linkTargets(doc: Y.Doc): string[] {
  return chipTargets(
    doc,
    PAGE_LINK_NODE,
    'pageId',
    (id) => PageId.safeParse(id).success,
  );
}

/** The tasks a document mentions, in order of first appearance. */
export function mentionedTasks(doc: Y.Doc): string[] {
  return chipTargets(
    doc,
    TASK_MENTION_NODE,
    'taskId',
    (id) => TaskId.safeParse(id).success,
  );
}

/** What saving a page changed: pages that gained or lost a link from it, and
 * tasks it started or stopped mentioning. */
export interface IndexChange {
  pages: string[];
  tasks: string[];
}

/**
 * Keeps the `page_links` and `task_mentions` tables in step with the chips in
 * each page, for backlinks and a task's pages.
 */
export class PageLinkIndex {
  #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
    this.#rebuildIfStale();
  }

  /**
   * Stores the links and task chips in a page. Call inside the transaction
   * that saved it. Returns the pages and tasks whose lists changed.
   */
  index(id: string, doc: Y.Doc): IndexChange {
    // A page linking to itself is no backlink worth showing.
    const pages = this.#sync(
      'page_links',
      'source_id',
      'target_id',
      id,
      linkTargets(doc).filter((target) => target !== id),
    );
    const tasks = this.#sync(
      'task_mentions',
      'page_id',
      'task_id',
      id,
      mentionedTasks(doc),
    );
    return { pages, tasks };
  }

  /** Makes `table` hold exactly `targets` for `id`. Returns what changed. */
  #sync(
    table: 'page_links' | 'task_mentions',
    source: string,
    target: string,
    id: string,
    targets: string[],
  ): string[] {
    const sqlite = this.#db.$client;
    const before = new Set(
      (
        sqlite
          .prepare(`SELECT ${target} AS id FROM ${table} WHERE ${source} = ?`)
          .all(id) as { id: string }[]
      ).map((row) => row.id),
    );
    const after = new Set(targets);
    const added = [...after].filter((t) => !before.has(t));
    const removed = [...before].filter((t) => !after.has(t));
    const insert = sqlite.prepare(
      `INSERT INTO ${table} (${source}, ${target}) VALUES (?, ?)`,
    );
    const remove = sqlite.prepare(
      `DELETE FROM ${table} WHERE ${source} = ? AND ${target} = ?`,
    );
    for (const t of added) insert.run(id, t);
    for (const t of removed) remove.run(id, t);
    return [...added, ...removed];
  }

  /** Pages that mention task `id`, by title. */
  mentions(id: string): PageRef[] {
    return this.#db.$client
      .prepare(
        `SELECT pages.id AS id, pages.title AS title
         FROM task_mentions JOIN pages ON pages.id = task_mentions.page_id
         WHERE task_mentions.task_id = ? AND pages.trashed_at IS NULL
         ORDER BY pages.title COLLATE NOCASE, pages.id`,
      )
      .all(id) as PageRef[];
  }

  /** Pages that link to `id`, by title. */
  backlinks(id: string): PageRef[] {
    return this.#db.$client
      .prepare(
        `SELECT pages.id AS id, pages.title AS title
         FROM page_links JOIN pages ON pages.id = page_links.source_id
         WHERE page_links.target_id = ? AND pages.trashed_at IS NULL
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
      sqlite.prepare('DELETE FROM task_mentions').run();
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
