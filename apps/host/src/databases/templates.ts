import type { Page, RowTemplates as Templates } from '@ariadne/contracts';
import { asc, eq } from 'drizzle-orm';
import { databases } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages as pageRows } from '../db/schema.ts';
import { PageError, type Tx } from '../page-rows.ts';
import type { PageStore } from '../pages.ts';
import type { RowPropertyStore } from './properties.ts';
import { copiedValues, copyBody } from './row-copy.ts';
import { templatesUnder } from './row-pages.ts';
import { databasesAmong } from './store.ts';

/*
 * Row templates (#914): a database's subpages marked as templates. A
 * template is edited like any row page, its properties under its title;
 * New copies its title, icon, text and values into a new row. One of them
 * can be the default, which New uses unless told otherwise.
 */

type PageRow = typeof pageRows.$inferSelect;

/** Database `databaseId`'s templates, in order. */
function templatesOf(tx: Tx, databaseId: string): PageRow[] {
  return tx
    .select()
    .from(pageRows)
    .where(templatesUnder(databaseId))
    .orderBy(asc(pageRows.position))
    .all();
}

function requireDatabase(tx: Tx, databaseId: string): void {
  if (!databasesAmong(tx, [databaseId]).has(databaseId)) {
    throw new PageError('That page is not a database.');
  }
}

/** Template `id` of database `databaseId`, refused when it is none. */
function requireTemplate(tx: Tx, databaseId: string, id: string): PageRow {
  const found = templatesOf(tx, databaseId).find((page) => page.id === id);
  if (!found) {
    throw new PageError(
      'That template is gone. Choose another one from New’s list.',
    );
  }
  return found;
}

/** The stored default template, while it is still a live template. */
function defaultOf(tx: Tx, databaseId: string, live: readonly PageRow[]) {
  const id = tx
    .select({ id: databases.defaultTemplateId })
    .from(databases)
    .where(eq(databases.pageId, databaseId))
    .get()?.id;
  return live.find((page) => page.id === id);
}

function listed(tx: Tx, databaseId: string): Templates {
  const found = templatesOf(tx, databaseId);
  return {
    templates: found.map(({ id, title, icon }) => ({ id, title, icon })),
    defaultId: defaultOf(tx, databaseId, found)?.id ?? null,
  };
}

export class RowTemplateStore {
  #db: WorkspaceDb;
  #pages: PageStore;
  #rows: RowPropertyStore;

  constructor(db: WorkspaceDb, pages: PageStore, rows: RowPropertyStore) {
    this.#db = db;
    this.#pages = pages;
    this.#rows = rows;
  }

  /** Database `databaseId`'s templates, in order, and its default one. */
  list(databaseId: string): Templates {
    return this.#db.transaction((tx) => {
      requireDatabase(tx, databaseId);
      return listed(tx, databaseId);
    });
  }

  /**
   * Adds a row at the end of database `databaseId`, copied from
   * `template`: the default one when left out, none for null. `title`
   * replaces the template's.
   */
  newRow(
    databaseId: string,
    template: string | null | undefined,
    origin: unknown,
    title?: string,
  ): Page {
    return this.#copy({ databaseId, origin, title }, (tx) => {
      if (template === null) return undefined;
      if (template !== undefined) {
        return requireTemplate(tx, databaseId, template);
      }
      return defaultOf(tx, databaseId, templatesOf(tx, databaseId));
    });
  }

  /**
   * Adds a template at the end of database `databaseId`'s: an empty one,
   * or a copy of template `from`.
   */
  create(databaseId: string, from: string | undefined, origin: unknown) {
    return this.#copy({ databaseId, origin, asTemplate: true }, (tx) =>
      from === undefined ? undefined : requireTemplate(tx, databaseId, from),
    );
  }

  /** Makes template `id` database `databaseId`'s default; null for none. */
  setDefault(databaseId: string, id: string | null): Templates {
    return this.#db.transaction((tx) => {
      requireDatabase(tx, databaseId);
      if (id !== null) requireTemplate(tx, databaseId, id);
      tx.update(databases)
        .set({ defaultTemplateId: id })
        .where(eq(databases.pageId, databaseId))
        .run();
      return listed(tx, databaseId);
    });
  }

  /**
   * Adds a page at the end of database `databaseId`, a copy of the page
   * `source` finds (blank when none), marked a template when `asTemplate`.
   * All or none; clients hear of it once it is in.
   */
  #copy(
    {
      databaseId,
      origin,
      title,
      asTemplate = false,
    }: {
      databaseId: string;
      origin: unknown;
      title?: string | undefined;
      asTemplate?: boolean;
    },
    source: (tx: Tx) => PageRow | undefined,
  ): Page {
    const pages = this.#pages;
    return pages.hold(() =>
      this.#db.transaction((tx) => {
        requireDatabase(tx, databaseId);
        const from = source(tx);
        let page = pages.create(databaseId, title ?? from?.title ?? '', origin);
        if (asTemplate) page = pages.setTemplate(page.id, true, origin);
        if (!from) return page;
        copyBody(pages, from, page.id, origin);
        const changes = copiedValues(tx, databaseId, [from.id], [page.id]);
        // Last, so nothing after it can roll back what it told views.
        if (changes.length > 0) this.#rows.setValues(changes, origin);
        return { ...page, icon: from.icon };
      }),
    );
  }
}
