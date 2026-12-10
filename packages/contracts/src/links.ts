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

/** Longest link the app opens outside a page. */
const MAX_OUTSIDE_LINK_CHARS = 2_048;

/** A link from a message or a PDF that the app may open, and where. */
export type OutsideLink =
  /** A web page, for a browser. */
  | { kind: 'web'; url: string }
  /** An address to write to, for the computer's mail app. */
  | { kind: 'mail'; url: string };

/**
 * What a link written by someone else (a message, a PDF) may open: a web
 * page without a user name in it, or a mailto link that keeps only its
 * address, subject and body, since other fields (`attach`, `cc`) are how
 * mail links trick some mail apps. Undefined for anything else.
 */
export function outsideLink(link: string): OutsideLink | undefined {
  if (link.length > MAX_OUTSIDE_LINK_CHARS * 4) return undefined;
  let target: URL;
  try {
    target = new URL(link);
  } catch {
    return undefined;
  }
  if (target.protocol === 'http:' || target.protocol === 'https:') {
    if (target.username || target.password) return undefined;
    return target.href.length <= MAX_OUTSIDE_LINK_CHARS
      ? { kind: 'web', url: target.href }
      : undefined;
  }
  if (target.protocol !== 'mailto:') return undefined;
  const kept = new URLSearchParams();
  for (const field of ['subject', 'body']) {
    const value = target.searchParams.get(field);
    if (value !== null) kept.set(field, value);
  }
  const query = kept.size > 0 ? `?${kept.toString()}` : '';
  const mailto = `mailto:${target.pathname}${query}`;
  return mailto.length <= MAX_OUTSIDE_LINK_CHARS
    ? { kind: 'mail', url: mailto }
    : undefined;
}
