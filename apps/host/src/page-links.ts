import {
  PAGE_CONTENT_FIELD,
  PageId,
  TaskId,
  type PageRef,
  type Passage,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { linkPassages } from './backlinks/passages.ts';
import { PAGE_LINK_NODE } from './backlinks/text-blocks.ts';
import type { WorkspaceDb } from './db/index.ts';

/**
 * Bumped when the way links are read from pages changes, to rebuild them.
 * 3: the passages links sit in (#825).
 */
const LINK_INDEX_VERSION = '3';
const LINK_INDEX_KEY = 'links.version';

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
   * that saved it. Returns the pages and tasks whose lists changed, a
   * page's when the passages its links sit in changed too.
   */
  index(id: string, doc: Y.Doc): IndexChange {
    const passages = linkPassages(doc);
    // A page linking to itself is no backlink worth showing.
    for (const target of passages.keys()) {
      if (target === id || !PageId.safeParse(target).success)
        passages.delete(target);
    }
    const pages = this.#syncLinks(id, passages);
    const tasks = this.#sync(
      'task_mentions',
      'page_id',
      'task_id',
      id,
      mentionedTasks(doc),
    );
    return { pages, tasks };
  }

  /** Makes `page_links` hold `passages` by target for page `id`. */
  #syncLinks(id: string, passages: Map<string, Passage[]>): string[] {
    const sqlite = this.#db.$client;
    const before = new Map(
      (
        sqlite
          .prepare(
            'SELECT target_id AS target, passages FROM page_links WHERE source_id = ?',
          )
          .all(id) as { target: string; passages: string }[]
      ).map((row) => [row.target, row.passages]),
    );
    const changed: string[] = [];
    const write = sqlite.prepare(
      `INSERT INTO page_links (source_id, target_id, passages) VALUES (?, ?, ?)
       ON CONFLICT (source_id, target_id) DO UPDATE SET passages = excluded.passages`,
    );
    for (const [target, list] of passages) {
      const json = JSON.stringify(list);
      if (before.get(target) === json) continue;
      write.run(id, target, json);
      changed.push(target);
    }
    const remove = sqlite.prepare(
      'DELETE FROM page_links WHERE source_id = ? AND target_id = ?',
    );
    for (const target of before.keys()) {
      if (passages.has(target)) continue;
      remove.run(id, target);
      changed.push(target);
    }
    return changed;
  }

  /** Makes `table` hold exactly `targets` for `id`. Returns what changed. */
  #sync(
    table: 'task_mentions',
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
        `SELECT p.id AS id, p.title AS title
         FROM task_mentions JOIN live_pages p ON p.id = task_mentions.page_id
         WHERE task_mentions.task_id = ?
         ORDER BY p.title COLLATE NOCASE, p.id`,
      )
      .all(id) as PageRef[];
  }

  /** Pages that link to `id`, by title. */
  backlinks(id: string): PageRef[] {
    return this.#db.$client
      .prepare(
        `SELECT p.id AS id, p.title AS title
         FROM page_links JOIN live_pages p ON p.id = page_links.source_id
         WHERE page_links.target_id = ?
         ORDER BY p.title COLLATE NOCASE, p.id`,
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
