import { z } from 'zod';
import { PageIcon, PageId, PageTitle } from './pages.ts';

/**
 * Backlinks: the passages of other pages that link to a page, and the
 * passages that name its title without linking to it (unlinked mentions),
 * with Link to turn one into a link.
 */

/** Stands for a chip or other inline item in a block's plain text. */
export const INLINE_OBJECT = '￼';

/** Most characters a passage shows on either side of what it is about. */
export const PASSAGE_SIDE_CHARS = 160;

/** Most passages one page shows for another, in Linked from or mentions. */
export const MAX_PASSAGES_PER_PAGE = 20;

/** Most parts in one passage, and characters in one part. */
export const MAX_PASSAGE_PARTS = 200;
export const MAX_PART_CHARS = 1_000;

/** Pages Linked from shows at first; Show more asks for this many more. */
export const BACKLINK_PAGE_STEP = 100;

/** Most pages Unlinked mentions lists. */
export const MAX_MENTION_PAGES = 50;

/** A title shorter than this finds no mentions: it would match everywhere. */
export const MIN_MENTION_CHARS = 2;

/**
 * One piece of a passage: plain text, or a chip, which names the page it
 * links to (`pageId`) so the app can show that page's current title.
 * `match` marks the link or mention the passage is shown for.
 */
export const PassagePart = z.object({
  text: z.string().max(MAX_PART_CHARS),
  pageId: PageId.optional(),
  match: z.literal(true).optional(),
});
export type PassagePart = z.infer<typeof PassagePart>;

/**
 * The sentence around a link or mention. `at` counts which link to the page
 * (or which mention of its title) the passage starts at, from 0 in page
 * order, so opening the page can land there.
 */
export const Passage = z.object({
  parts: z.array(PassagePart).max(MAX_PASSAGE_PARTS),
  at: z.number().int().min(0),
  /** The passage starts or ends inside a sentence: text was left out there. */
  cutBefore: z.boolean(),
  cutAfter: z.boolean(),
});
export type Passage = z.infer<typeof Passage>;

/** A page with its passages about another page. */
export const PassageGroup = z.object({
  id: PageId,
  title: PageTitle,
  icon: PageIcon,
  passages: z.array(Passage).max(MAX_PASSAGES_PER_PAGE),
});
export type PassageGroup = z.infer<typeof PassageGroup>;

export const MentionUndoId = z.uuid();

export const BacklinkMethods = {
  /**
   * The pages that link to page `id`, by title, each with the passages its
   * links sit in: the first `limit` pages, and how many there are.
   */
  'backlinks.list': {
    params: z.object({
      id: PageId,
      limit: z.number().int().min(1).max(10_000).default(BACKLINK_PAGE_STEP),
    }),
    result: z.object({
      pages: z.array(PassageGroup),
      total: z.number().int().min(0),
    }),
  },
  /**
   * Pages whose text names page `id`'s title without linking to it, with
   * the passages, by title. `more` says there were more than were listed.
   */
  'backlinks.mentions': {
    params: z.object({ id: PageId }),
    result: z.object({
      pages: z.array(PassageGroup).max(MAX_MENTION_PAGES),
      more: z.boolean(),
    }),
  },
  /**
   * Turns mention `at` of page `id`'s title in page `sourceId` into a link
   * to it. Returns the id that undoes it, for a short while.
   */
  'backlinks.link': {
    params: z.object({
      id: PageId,
      sourceId: PageId,
      at: z.number().int().min(0),
    }),
    result: z.object({ undoId: MentionUndoId }),
  },
  /**
   * Puts the text back where a link made by `backlinks.link` is. False
   * when the link was changed or removed since, so there is nothing to undo.
   */
  'backlinks.undoLink': {
    params: z.object({ undoId: MentionUndoId }),
    result: z.object({ undone: z.boolean() }),
  },
} as const;

export const BacklinkEvents = [
  /**
   * The text of these pages changed: views that list mentions look again.
   * Sent to every client, at most about once a second.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('pages.edited'),
    data: z.object({ ids: z.array(PageId) }),
  }),
] as const;

/** A span of text, from `from` up to `to`. */
export interface TextRange {
  from: number;
  to: number;
}

const WORD_CHAR = '[\\p{L}\\p{N}_]';

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds where `title` is named in a block's text as whole words, ignoring
 * case, with any run of spaces between its words. The host and the app
 * both count mentions with it, so `Passage.at` means the same to each.
 * Undefined when the title is too short to look for.
 */
export function mentionFinder(
  title: string,
): ((text: string) => TextRange[]) | undefined {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.join(' ').length < MIN_MENTION_CHARS) return undefined;
  // An escaped title between fixed look-arounds: no backtracking blow-up.
  const pattern = new RegExp(
    `(?<!${WORD_CHAR})${words.map(escapeRegExp).join('\\s+')}(?!${WORD_CHAR})`,
    'giu',
  );
  return (text) => {
    const ranges: TextRange[] = [];
    for (const match of text.matchAll(pattern)) {
      ranges.push({ from: match.index, to: match.index + match[0].length });
    }
    return ranges;
  };
}
