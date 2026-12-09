import { z } from 'zod';

/** Largest Yjs update a client may send in one call, as base64. */
export const MAX_PAGE_UPDATE_BASE64 = 2 * 1024 * 1024;

export const PageId = z.uuid();
export type PageId = z.infer<typeof PageId>;

export const PageTitle = z.string().max(500);

/** One page in the tree. Its content lives in a separate Yjs document. */
export const Page = z.object({
  id: PageId,
  parentId: PageId.nullable(),
  title: PageTitle,
  /** Position among siblings, from 0. */
  position: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
});
export type Page = z.infer<typeof Page>;

/** A Yjs update or state, base64-encoded for JSON. */
export const YjsUpdate = z
  .string()
  .max(MAX_PAGE_UPDATE_BASE64)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/);
export type YjsUpdate = z.infer<typeof YjsUpdate>;

export const PageMethods = {
  /** Every page, ordered by parent then position. */
  'pages.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(Page),
  },
  'pages.create': {
    params: z.object({
      parentId: PageId.nullable().default(null),
      title: PageTitle.default(''),
    }),
    result: Page,
  },
  'pages.rename': {
    params: z.object({ id: PageId, title: PageTitle }),
    result: Page,
  },
  /** Moves a page under `parentId` (null for the top level) at `index`. */
  'pages.move': {
    params: z.object({
      id: PageId,
      parentId: PageId.nullable(),
      index: z.number().int().nonnegative(),
    }),
    result: z.array(Page),
  },
  /** Deletes a page and everything under it. */
  'pages.delete': {
    params: z.object({ id: PageId }),
    result: z.object({ deleted: z.array(PageId) }),
  },
  /** The page's full Yjs state. */
  'pages.load': {
    params: z.object({ id: PageId }),
    result: z.object({ state: YjsUpdate }),
  },
  /** Applies a Yjs update from the editor and stores the result. */
  'pages.update': {
    params: z.object({ id: PageId, update: YjsUpdate }),
    result: z.object({ updatedAt: z.iso.datetime() }),
  },
} as const;
