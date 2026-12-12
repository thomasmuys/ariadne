import { z } from 'zod';
import { ProjectIcon, ProjectId } from './projects.ts';
import { MAX_NARROWED_HITS, SearchSpan } from './search-scope.ts';

/**
 * Largest Yjs update a client may send in one call, as base64. Must stay
 * well under the host's WebSocket message limit (8 MiB).
 */
export const MAX_PAGE_UPDATE_BASE64 = 4 * 1024 * 1024;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The Yjs XML fragment that holds a page's content. */
export const PAGE_CONTENT_FIELD = 'content';

/** Marks the start and end of a matched word in a search snippet. */
export const MATCH_START = '\u0002';
export const MATCH_END = '\u0003';

export const PageId = z.uuid();
export type PageId = z.infer<typeof PageId>;

export const PageTitle = z.string().max(500);

/** A short mark shown before the title, usually one emoji. Empty for none. */
export const PageIcon = ProjectIcon;

/** One page in the tree. Its content lives in a separate Yjs document. */
export const Page = z.object({
  id: PageId,
  parentId: PageId.nullable(),
  title: PageTitle,
  icon: PageIcon,
  /**
   * Its place among its siblings: pages sort by it, with room between them
   * (see `positionBetween`). It may be negative; only the order counts.
   */
  position: z.number().int(),
  /** New page offers it as a starting point. */
  isTemplate: z.boolean(),
  /** Its subpages are a database's rows: the tree shows it as one node. */
  isDatabase: z.boolean(),
  /** The project it belongs to, or null. A page's children share its project. */
  projectId: ProjectId.nullable(),
  updatedAt: z.iso.datetime(),
});
export type Page = z.infer<typeof Page>;

/** A Yjs update from an editor, base64-encoded for JSON. */
export const YjsUpdate = z.string().max(MAX_PAGE_UPDATE_BASE64).regex(BASE64);
export type YjsUpdate = z.infer<typeof YjsUpdate>;

/** A page's whole Yjs state from the host. Grows with the page, so no cap. */
export const YjsState = z.string().regex(BASE64);

/** One page found by a search. */
export const PageSearchHit = z.object({
  id: PageId,
  title: PageTitle,
  /**
   * A short piece of the page's text around the match. Matched words sit
   * between MATCH_START and MATCH_END; it is plain text, never HTML.
   */
  snippet: z.string(),
  /**
   * The title with its matched words between MATCH_START and MATCH_END;
   * left out when no word of the title matched.
   */
  titleMatch: z.string().optional(),
});
export type PageSearchHit = z.infer<typeof PageSearchHit>;

/** A page another page links to, or is linked from. */
export const PageRef = z.object({ id: PageId, title: PageTitle });
export type PageRef = z.infer<typeof PageRef>;

/**
 * Where a page-link chip points, in Markdown for agents:
 * `[Title](ariadne:page/<id>)`.
 */
export const PAGE_LINK_PREFIX = 'ariadne:page/';

/** Templates that come with Ariadne, offered by New page next to the user's own. */
export const StarterTemplateId = z.enum([
  'game-design-doc',
  'meeting-notes',
  'bug-report',
  'daily-note',
]);
export type StarterTemplateId = z.infer<typeof StarterTemplateId>;
export const STARTER_TEMPLATES: readonly {
  id: StarterTemplateId;
  title: string;
}[] = [
  { id: 'game-design-doc', title: 'Game design doc' },
  { id: 'meeting-notes', title: 'Meeting notes' },
  { id: 'bug-report', title: 'Bug report' },
  { id: 'daily-note', title: 'Daily note' },
];

/** What a new page starts from: one of the user's template pages, or a starter. */
export const TemplateRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page'), id: PageId }),
  z.object({ kind: z.literal('starter'), id: StarterTemplateId }),
]);
export type TemplateRef = z.infer<typeof TemplateRef>;

/** Who made the changes a page version holds. */
export const PageVersionAuthor = z.enum([
  /** The person using the app. */
  'user',
  /** The AI panel in the app. */
  'ai',
  /** An outside agent, through MCP. */
  'agent',
]);
export type PageVersionAuthor = z.infer<typeof PageVersionAuthor>;

export const PageVersionId = z.number().int().positive();

/** A saved version of a page's content. */
export const PageVersion = z.object({
  id: PageVersionId,
  createdAt: z.iso.datetime(),
  author: PageVersionAuthor,
  /** When this version is a restore: the time of the version it brought back. */
  restoredFrom: z.iso.datetime().nullable(),
});
export type PageVersion = z.infer<typeof PageVersion>;

/** Days a page stays in the trash before it is deleted for good. */
export const TRASH_DAYS = 30;

/** A page in the trash, with the pages that went there inside it. */
export const TrashedPage = z.object({
  id: PageId,
  title: PageTitle,
  /** The project it was in, or null. */
  projectId: ProjectId.nullable(),
  trashedAt: z.iso.datetime(),
  /** How many pages inside it went to the trash with it. */
  subpages: z.number().int().nonnegative(),
});
export type TrashedPage = z.infer<typeof TrashedPage>;

/** Where to put a page back, even if moving it spread out the sort keys. */
export function pagePlace(pages: readonly Page[], page: Page) {
  const { parentId, projectId, position } = page;
  const index = pages.filter(
    (p) =>
      p.parentId === parentId &&
      p.projectId === projectId &&
      p.position < position,
  ).length;
  return { parentId, projectId, index };
}

export const MAX_TEMPLATE_TASKS = 50;

/** Only undo the branch and fresh tasks made by this duplication. */
export const PageCopyUndo = z.object({
  branch: z.string().length(64),
  tasks: z
    .array(z.object({ id: z.uuid(), updatedAt: z.iso.datetime() }))
    .max(MAX_TEMPLATE_TASKS),
});
export type PageCopyUndo = z.infer<typeof PageCopyUndo>;

export const PageMethods = {
  'pages.duplicate': {
    params: z.object({ id: PageId }),
    result: z.object({ page: Page, undo: PageCopyUndo }),
  },
  'pages.undoDuplicate': {
    params: z.object({ id: PageId, undo: PageCopyUndo }),
    result: z.object({ deleted: z.array(PageId) }),
  },
  /** Every page, ordered by parent then position. */
  'pages.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(Page),
  },
  'pages.create': {
    params: z
      .object({
        parentId: PageId.nullable().default(null),
        title: PageTitle.default(''),
        /** For a top-level page; a page inside another takes its parent's. */
        projectId: ProjectId.nullable().default(null),
      })
      .prefault({}),
    result: Page,
  },
  /**
   * Creates a page with a copy of a template's title and content at the end
   * of `parentId`. Each task mentioned in the template is copied as a new
   * task, and the new page mentions the copies.
   */
  'pages.createFromTemplate': {
    params: z.object({
      template: TemplateRef,
      parentId: PageId.nullable().default(null),
      /** For a top-level page; the copied tasks join the page's project. */
      projectId: ProjectId.nullable().default(null),
    }),
    result: z.object({ page: Page, tasksCreated: z.number().int() }),
  },
  /**
   * Makes a page a database whose rows are its subpages, or an ordinary
   * page again. A page turned back keeps its properties and views for
   * `TRASH_DAYS`, so turning it into a database again brings them back.
   */
  'pages.setDatabase': {
    params: z.object({ id: PageId, isDatabase: z.boolean() }),
    result: Page,
  },
  /** Marks a page as a template, or makes it an ordinary page again. */
  'pages.setTemplate': {
    params: z.object({ id: PageId, isTemplate: z.boolean() }),
    result: Page,
  },
  'pages.rename': {
    params: z.object({ id: PageId, title: PageTitle }),
    result: Page,
  },
  /** Gives a page an icon, or takes it away with `''`. */
  'pages.setIcon': {
    params: z.object({ id: PageId, icon: PageIcon }),
    result: Page,
  },
  /**
   * Moves a page under `parentId` (null for the top level) at `index`. At
   * the top level, `projectId` picks which project's pages it joins (left
   * out, it stays in its own). Inside another page it takes that page's
   * project. Pages inside it move along.
   */
  'pages.move': {
    params: z.object({
      id: PageId,
      parentId: PageId.nullable(),
      index: z.number().int().nonnegative(),
      projectId: ProjectId.nullable().optional(),
    }),
    result: z.array(Page),
  },
  /**
   * Moves a page and everything under it to the trash. `deleted` lists the
   * ids that left the tree.
   */
  'pages.delete': {
    params: z.object({ id: PageId }),
    result: z.object({ deleted: z.array(PageId) }),
  },
  /** The pages in the trash, most recently trashed first. */
  'pages.listTrash': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(TrashedPage),
  },
  /**
   * Puts a trashed page and its subpages back where it was, or at the end of
   * the top level when that parent is gone or in the trash too. Returns the
   * restored pages.
   */
  'pages.untrash': {
    params: z.object({ id: PageId }),
    result: z.object({ restored: z.array(Page) }),
  },
  /** Deletes a trashed page and its subpages for good, history included. */
  'pages.deleteForever': {
    params: z.object({ id: PageId }),
    result: z.object({ deleted: z.array(PageId) }),
  },
  /**
   * Deletes the trashed pages `ids` (the ones the user saw) and the pages
   * inside them for good. Pages trashed since stay.
   */
  'pages.emptyTrash': {
    params: z.object({ ids: z.array(PageId).max(10_000) }),
    result: z.object({ deleted: z.array(PageId) }),
  },
  /** The page's full Yjs state. */
  'pages.load': {
    params: z.object({ id: PageId }),
    result: z.object({ state: YjsState }),
  },
  /** Applies a Yjs update from the editor and stores the result. */
  'pages.update': {
    params: z.object({
      id: PageId,
      update: YjsUpdate,
      /**
       * Set when the user took the assistant's suggestion (Ask AI), so
       * History names the assistant and other windows can undo it.
       */
      by: z.literal('ai').optional(),
    }),
    result: z.object({ updatedAt: z.iso.datetime() }),
  },
  /**
   * The pages this connection has open. The host then sends `page.updated`
   * events for them. Each call replaces the previous set.
   */
  'pages.watch': {
    params: z.object({ ids: z.array(PageId).max(100) }),
    result: z.object({ watching: z.number().int() }),
  },
  /**
   * Pages whose title or text contain every word of `query` (as a word or
   * its start), best first, then, to fill `limit`, pages with the words
   * inside other words or with one typo; with no words, the most recently
   * changed. `projectId` keeps to one
   * project's pages, and `after` and `before` to when they last changed.
   */
  'pages.search': {
    params: SearchSpan.extend({
      query: z.string().max(500),
      limit: z.number().int().min(1).max(MAX_NARROWED_HITS).default(20),
      projectId: ProjectId.optional(),
    }),
    result: z.array(PageSearchHit),
  },
  /**
   * The pages this page links to, in the order the links appear, and the
   * pages that link to it, by title. Deleted pages are left out.
   */
  'pages.links': {
    params: z.object({ id: PageId }),
    result: z.object({
      links: z.array(PageRef),
      backlinks: z.array(PageRef),
    }),
  },
  /** The page's saved versions, newest first. */
  'pages.history': {
    params: z.object({ id: PageId }),
    result: z.array(PageVersion),
  },
  /** One version's full Yjs state, to preview or compare. */
  'pages.version': {
    params: z.object({ id: PageId, versionId: PageVersionId }),
    result: z.object({ state: YjsState }),
  },
  /**
   * Puts a version's content back on the page, as a change on top of the
   * current one, and saves that as a new version. Returns the update, so the
   * caller's editor can apply it (other clients get it as `page.updated`).
   */
  'pages.restore': {
    params: z.object({ id: PageId, versionId: PageVersionId }),
    result: z.object({ update: YjsState, updatedAt: z.iso.datetime() }),
  },
} as const;
