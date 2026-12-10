import { PAGE_CONTENT_FIELD, type Page } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { fromMarkdown } from '../markdown/parse.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { editPage } from '../page-edit.ts';
import type { PageStore } from '../pages.ts';

/** Ariadne's docs, as paths inside its source folder, in reading order. */
export const ARIADNE_DOCS = [
  'docs/vision.md',
  'AGENTS.md',
  'docs/glossary.md',
  'docs/engineering.md',
  'docs/design.md',
  'docs/lessons.md',
  'DECISIONS.md',
] as const;

/** The page the docs go under. */
export const DOCS_TITLE = 'Docs';

/** Longest doc read; anything past it is left out. */
export const MAX_DOC_BYTES = 200_000;

const DOCS_KEY = 'improve.docs';

/** What was brought in: the parent page, and each doc's page and content hash. */
const Mirror = z.object({
  parentId: z.string(),
  pages: z.record(z.string(), z.object({ id: z.string(), hash: z.string() })),
});
type Mirror = z.infer<typeof Mirror>;

/**
 * Ariadne's docs as pages in its project, so the user, the AI and agents
 * read them like any page. Each page follows its file: when the file
 * changed since the last look, the page gets the file's content again
 * (the page's history keeps what it had). A deleted page comes back.
 */
export class DocPages {
  readonly #db: WorkspaceDb;
  readonly #pages: PageStore;

  constructor(db: WorkspaceDb, pages: PageStore) {
    this.#db = db;
    this.#pages = pages;
  }

  /** Brings the docs in `folder` into project `projectId`'s Docs page. */
  async sync(projectId: string, folder: string): Promise<void> {
    const files = await Promise.all(
      ARIADNE_DOCS.map(async (path) => ({
        path,
        text: await readCapped(join(folder, path), MAX_DOC_BYTES),
      })),
    );
    const all = this.#pages.list();
    const live = new Set(all.map((page) => page.id));
    const kept = this.#read();
    const parentId = this.#parent(kept, all, projectId);
    const mirror: Mirror = { parentId, pages: {} };
    for (const { path, text } of files) {
      const before = parentId === kept?.parentId ? kept.pages[path] : undefined;
      // A file missing for now keeps its page, so it is not made twice.
      const page =
        text === undefined
          ? before
          : this.#syncOne({ parentId, path, text, before }, live);
      if (page) mirror.pages[path] = page;
    }
    this.#write(mirror);
  }

  /** One doc's page, made or refreshed as needed; undefined if unreadable. */
  #syncOne(
    {
      parentId,
      path,
      text,
      before,
    }: {
      parentId: string;
      path: string;
      text: string;
      before: { id: string; hash: string } | undefined;
    },
    live: ReadonlySet<string>,
  ): { id: string; hash: string } | undefined {
    const hash = createHash('sha256').update(text).digest('hex');
    if (before && live.has(before.id) && before.hash === hash) return before;
    let blocks;
    try {
      blocks = fromMarkdown(text);
    } catch (error) {
      console.warn(`[host] could not read ${path} as Markdown`, error);
      return before && live.has(before.id) ? before : undefined;
    }
    const id =
      before && live.has(before.id)
        ? before.id
        : this.#pages.create(parentId, docTitle(path, text)).id;
    // As an agent's change: the page's history first keeps what the user
    // wrote there, even within the last minute (docs/lessons.md, PR #365).
    editPage(
      this.#pages,
      id,
      (doc) => {
        const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
        doc.transact(() => {
          content.delete(0, content.length);
          content.insert(0, blocks);
        });
      },
      AGENT_ORIGIN,
    );
    return { id, hash };
  }

  /**
   * The Docs page: the one made before, moved back into the project if it
   * left it (a deleted project leaves its pages in none), or a new one.
   */
  #parent(
    kept: Mirror | undefined,
    all: readonly Page[],
    projectId: string,
  ): string {
    const page = kept && all.find((p) => p.id === kept.parentId);
    if (!page)
      return this.#pages.create(null, DOCS_TITLE, undefined, projectId).id;
    if (page.projectId !== projectId || page.parentId !== null)
      this.#pages.move(page.id, null, 0, undefined, projectId);
    return page.id;
  }

  #read(): Mirror | undefined {
    const row = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, DOCS_KEY))
      .get();
    if (!row) return undefined;
    try {
      const parsed = Mirror.safeParse(JSON.parse(row.value));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined; // Unreadable: start the docs over.
    }
  }

  #write(mirror: Mirror): void {
    const value = JSON.stringify(mirror);
    this.#db
      .insert(workspaceMeta)
      .values({ key: DOCS_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
  }
}

/** A doc's title: its first `# ` heading, or its file name. */
export function docTitle(path: string, text: string): string {
  for (const line of text.split('\n', 20)) {
    const heading = /^# (.+)$/.exec(line.trim());
    if (heading?.[1]) return heading[1].trim().slice(0, 200);
  }
  return path.split('/').pop() ?? path;
}

/**
 * A file's text, at most `max` bytes of it, or undefined when it cannot be
 * read. A longer file is cut at a line end, so no half a character is left.
 */
export async function readCapped(
  path: string,
  max: number,
): Promise<string | undefined> {
  let file;
  try {
    file = await open(path, 'r');
  } catch {
    return undefined; // Not in this clone: that doc is left out.
  }
  try {
    const buffer = Buffer.alloc(max + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const text = buffer.subarray(0, bytesRead).toString('utf8');
    if (bytesRead <= max) return text;
    // The decoded text is never longer than its bytes, and a character cut
    // in half can only be the last one: drop everything after the last line
    // end, or, with none, that last character.
    const end = text.lastIndexOf('\n', max);
    return end >= 0 ? text.slice(0, end) : text.slice(0, -1);
  } catch {
    return undefined; // A folder by that name, or a read error.
  } finally {
    await file.close();
  }
}
