import {
  DAILY_PARENT_TITLE,
  DAILY_TEMPLATE_TITLE,
  type DailyNote,
  type RpcMethodName,
  type Page,
  type TemplateRef,
} from '@ariadne/contracts';
import { asc, eq, isNull } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import type { HostContext, HostFeature } from './host-feature.ts';
import { dailyNotes, pages, workspaceMeta } from './db/schema.ts';
import type { PageStore } from './pages.ts';
import type { TaskStore } from './tasks/store.ts';
import type { TemplateService } from './templates.ts';

/** Where the page that holds the daily notes is remembered. */
const PARENT_KEY = 'daily_notes_parent';

const fold = (title: string) => title.replace(/\s+/g, ' ').trim().toLowerCase();

/** Daily notes: one page per day. */
export function dailyFeature({
  db,
  workspace: { pages, tasks, templates },
}: HostContext): HostFeature<Extract<RpcMethodName, `daily.${string}`>> {
  const daily = new DailyNotes(db, pages, tasks, templates);
  return {
    handlers: {
      'daily.list': () => daily.list(),
      'daily.open': ({ date, title }) => daily.open(date, title),
    },
  };
}

/**
 * One page per day. Each is made on first open, from the user's "Daily note"
 * template or the starter, at the top of a "Daily notes" page.
 */
export class DailyNotes {
  #db: WorkspaceDb;
  #pages: PageStore;
  #tasks: TaskStore;
  #templates: TemplateService;

  constructor(
    db: WorkspaceDb,
    pages: PageStore,
    tasks: TaskStore,
    templates: TemplateService,
  ) {
    this.#db = db;
    this.#pages = pages;
    this.#tasks = tasks;
    this.#templates = templates;
  }

  /** Every daily note, oldest first, without those in the trash. */
  list(): DailyNote[] {
    return this.#db
      .select({ date: dailyNotes.date, pageId: dailyNotes.pageId })
      .from(dailyNotes)
      .innerJoin(pages, eq(pages.id, dailyNotes.pageId))
      .where(isNull(pages.trashedAt))
      .orderBy(asc(dailyNotes.date))
      .all();
  }

  /**
   * The note for `date`, made first if there is none. Making it happens in
   * one transaction, and clients hear about it once it is committed.
   */
  open(date: string, title: string): { page: Page; created: boolean } {
    return this.#pages.hold(() =>
      this.#tasks.hold(() =>
        this.#db.transaction(() => {
          const known = this.#db
            .select({ pageId: dailyNotes.pageId })
            .from(dailyNotes)
            .where(eq(dailyNotes.date, date))
            .get();
          const all = this.#pages.list();
          const existing = known && all.find((p) => p.id === known.pageId);
          if (existing) return { page: existing, created: false };

          const parentId = this.#parent(all);
          const { page } = this.#templates.create(
            this.#template(all),
            parentId,
            title,
          );
          // Newest first: just above the latest note older than this one.
          const dates = new Map(this.list().map((n) => [n.pageId, n.date]));
          const siblings = all
            .filter((p) => p.parentId === parentId)
            .sort((a, b) => a.position - b.position);
          const older = siblings.findIndex((p) => {
            const other = dates.get(p.id);
            return other !== undefined && other < date;
          });
          this.#pages.move(
            page.id,
            parentId,
            older === -1 ? siblings.length : older,
          );
          // The day's earlier note may be in the trash: this one replaces it.
          this.#db
            .insert(dailyNotes)
            .values({ date, pageId: page.id })
            .onConflictDoUpdate({
              target: dailyNotes.date,
              set: { pageId: page.id },
            })
            .run();
          const placed = this.#pages.list().find((p) => p.id === page.id);
          return { page: placed ?? page, created: true };
        }),
      ),
    );
  }

  /** The user's own "Daily note" template if there is one, else the starter. */
  #template(all: readonly Page[]): TemplateRef {
    const own = all.find(
      (page) =>
        page.isTemplate && fold(page.title) === fold(DAILY_TEMPLATE_TITLE),
    );
    return own
      ? { kind: 'page', id: own.id }
      : { kind: 'starter', id: 'daily-note' };
  }

  /** The page daily notes go under, made again if it was deleted. */
  #parent(all: readonly Page[]): string {
    const stored = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, PARENT_KEY))
      .get();
    if (stored && all.some((page) => page.id === stored.value)) {
      return stored.value;
    }
    const parent = this.#pages.create(null, DAILY_PARENT_TITLE);
    this.#db
      .insert(workspaceMeta)
      .values({ key: PARENT_KEY, value: parent.id })
      .onConflictDoUpdate({
        target: workspaceMeta.key,
        set: { value: parent.id },
      })
      .run();
    return parent.id;
  }
}
