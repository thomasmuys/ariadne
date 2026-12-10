import { z } from 'zod';
import { WebUrl } from './links.ts';
import { PageId } from './pages.ts';

/** Longest clipped text, as Markdown, one clip may add to a page. */
export const MAX_CLIP_MARKDOWN = 200_000;

/** Longest web page title a clip keeps. */
export const MAX_CLIP_TITLE = 500;

/** Where a clip came from: the web page's address and title. */
const ClipSource = z.object({
  url: WebUrl,
  title: z.string().max(MAX_CLIP_TITLE),
});

export const ClipMethods = {
  /**
   * Adds a link card for a web page to the end of a page, with the web
   * page's title, description and image when the host can fetch them, and
   * the `title` given otherwise.
   */
  'clips.link': {
    params: z.object({ pageId: PageId, ...ClipSource.shape }),
    result: z.object({ pageId: PageId }),
  },
  /**
   * Adds text clipped from a web page to the end of a page: a line naming
   * the web page, then the text's blocks. `markdown` is untrusted; the host
   * reads it like an agent's.
   */
  'clips.text': {
    params: z.object({
      pageId: PageId,
      ...ClipSource.shape,
      markdown: z.string().trim().min(1).max(MAX_CLIP_MARKDOWN),
    }),
    result: z.object({ pageId: PageId, blocks: z.number().int() }),
  },
} as const;
