import {
  MAX_MENTION_PAGES,
  mentionFinder,
  Passage,
  type PassageGroup,
} from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { z } from 'zod';
import type { WorkspaceDb } from '../db/index.ts';
import { EditError, editPage } from '../page-edit.ts';
import { PageError } from '../page-rows.ts';
import type { PageStore } from '../pages.ts';
import { typedWords } from '../search-terms/near-words.ts';
import { linkMention, unlinkMention, type MadeLink } from './link-mention.ts';
import { mentionPassages } from './passages.ts';

/** Pages the word index offers as mentions, at most, before reading them. */
const MENTION_CANDIDATES = MAX_MENTION_PAGES * 4;

/** How long Undo after Link works, and how many it keeps. */
const UNDO_MS = 10 * 60_000;
const MAX_UNDO = 100;

const StoredPassages = z.array(z.unknown());

interface PageRow {
  id: string;
  title: string;
  icon: string;
}

/** A link Link made, kept so Undo can take it back. */
interface Undo extends MadeLink {
  targetId: string;
  sourceId: string;
  until: number;
}

/** Reads stored passages; an old or damaged row shows none. */
function storedPassages(json: string): Passage[] {
  try {
    const parsed = StoredPassages.safeParse(JSON.parse(json));
    if (!parsed.success) return [];
    // One passage an older build stored badly leaves the others shown.
    return parsed.data.flatMap((item) => {
      const passage = Passage.safeParse(item);
      return passage.success ? [passage.data] : [];
    });
  } catch {
    return []; // Not JSON: the next save of that page writes it again.
  }
}

const byTitle = (a: PassageGroup, b: PassageGroup) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) ||
  a.id.localeCompare(b.id);

/**
 * The passages behind a page's backlinks, the passages that name it without
 * linking to it (unlinked mentions), and Link, which turns one into a link.
 */
export class Backlinks {
  #db: WorkspaceDb;
  #pages: PageStore;
  #undo = new Map<string, Undo>();

  constructor(db: WorkspaceDb, pages: PageStore) {
    this.#db = db;
    this.#pages = pages;
  }

  /** The first `limit` pages linking to `id`, by title, and how many link. */
  list(id: string, limit: number): { pages: PassageGroup[]; total: number } {
    const sqlite = this.#db.$client;
    const rows = sqlite
      .prepare(
        `SELECT p.id AS id, p.title AS title, p.icon AS icon, l.passages AS passages
         FROM page_links l JOIN live_pages p ON p.id = l.source_id
         WHERE l.target_id = ?
         ORDER BY p.title COLLATE NOCASE, p.id
         LIMIT ?`,
      )
      .all(id, limit) as (PageRow & { passages: string })[];
    const { total } = sqlite
      .prepare(
        `SELECT count(*) AS total
         FROM page_links l JOIN live_pages p ON p.id = l.source_id
         WHERE l.target_id = ?`,
      )
      .get(id) as { total: number };
    return {
      pages: rows.map((row) => ({
        id: row.id,
        title: row.title,
        icon: row.icon,
        passages: storedPassages(row.passages),
      })),
      total,
    };
  }

  /**
   * Pages whose text names page `id`'s title as whole words without linking
   * it, by title, with the passages: the word index finds the pages that
   * hold the title's words in a row, and only those are read.
   */
  mentions(id: string): { pages: PassageGroup[]; more: boolean } {
    const title = this.#page(id).title;
    const find = mentionFinder(title);
    const words = typedWords(title);
    if (!find || words.length === 0) return { pages: [], more: false };
    const candidates = this.#db.$client
      .prepare(
        `SELECT p.id AS id, p.title AS title, p.icon AS icon
         FROM page_search s JOIN live_pages p ON p.id = s.page_id
         WHERE page_search MATCH ? AND s.page_id != ?
         ORDER BY rank
         LIMIT ?`,
      )
      // Each word is letters, digits and `_` only: the phrase is safe as is.
      .all(`body : "${words.join(' ')}"`, id, MENTION_CANDIDATES) as PageRow[];
    const pages: PassageGroup[] = [];
    let more = false;
    for (const candidate of candidates) {
      const passages = this.#read(candidate.id, (doc) =>
        mentionPassages(doc, find),
      );
      if (passages.length === 0) continue;
      if (pages.length === MAX_MENTION_PAGES) {
        more = true;
        break;
      }
      pages.push({ ...candidate, passages });
    }
    return { pages: pages.sort(byTitle), more };
  }

  /**
   * Turns mention `at` of page `id`'s title in page `sourceId` into a link
   * to page `id`, as one change. Returns the id Undo takes.
   */
  link(id: string, sourceId: string, at: number, origin?: unknown): string {
    if (id === sourceId) throw new PageError('A page can’t link to itself.');
    const { title } = this.#page(id);
    const find = mentionFinder(title);
    if (!find) throw new PageError('That title is too short to link.');
    const made = this.#edit(
      sourceId,
      (doc) => linkMention(doc, find, at, { id, title }),
      origin,
    );
    const now = Date.now();
    for (const [key, entry] of this.#undo) {
      if (entry.until < now || this.#undo.size >= MAX_UNDO)
        this.#undo.delete(key);
    }
    const undoId = randomUUID();
    this.#undo.set(undoId, {
      ...made,
      targetId: id,
      sourceId,
      until: now + UNDO_MS,
    });
    return undoId;
  }

  /**
   * Puts back the text a link from `link` replaced. False when it can't:
   * too long ago, or the link was changed or removed since.
   */
  undoLink(undoId: string, origin?: unknown): boolean {
    const entry = this.#undo.get(undoId);
    this.#undo.delete(undoId);
    if (!entry || entry.until < Date.now()) return false;
    try {
      this.#edit(
        entry.sourceId,
        (doc) => unlinkMention(doc, entry, entry.targetId),
        origin,
      );
      return true;
    } catch (error) {
      if (error instanceof PageError) return false;
      throw error;
    }
  }

  /** Changes page `id`, with an edit's refusal in words for the user. */
  #edit<T>(id: string, edit: (doc: Y.Doc) => T, origin: unknown): T {
    try {
      return editPage(this.#pages, id, edit, origin);
    } catch (error) {
      if (error instanceof EditError) throw new PageError(error.message);
      throw error;
    }
  }

  /** Runs `read` over page `id`'s content. */
  #read<T>(id: string, read: (doc: Y.Doc) => T): T {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, this.#pages.load(id));
      return read(doc);
    } finally {
      doc.destroy();
    }
  }

  #page(id: string): PageRow {
    const row = this.#db.$client
      .prepare('SELECT id, title, icon FROM live_pages WHERE id = ?')
      .get(id) as PageRow | undefined;
    if (!row) throw new PageError('Page not found');
    return row;
  }
}
