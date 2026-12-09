import { z } from 'zod';
import { FileId } from './files.ts';

/** A web link, as pasted by the user. */
export const WebUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === 'https:' || protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Not a web link');

/** What a link card shows. Every field is plain text. */
export const LinkPreview = z.object({
  /** The page's address after redirects. */
  url: WebUrl,
  title: z.string().max(300),
  description: z.string().max(500),
  siteName: z.string().max(100),
  /** The page's preview image, stored by the host, if it has one. */
  image: FileId.nullable(),
});
export type LinkPreview = z.infer<typeof LinkPreview>;

export const LinkMethods = {
  /**
   * Fetches a web page's title, description and image for a link card. Never
   * fails for an unreachable page: the preview then holds only the address.
   */
  'links.preview': {
    params: z.object({ url: WebUrl }),
    result: LinkPreview,
  },
} as const;
