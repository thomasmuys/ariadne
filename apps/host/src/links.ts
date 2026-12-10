import {
  MAX_FILE_BYTES,
  sniffImageType,
  type LinkPreview,
} from '@ariadne/contracts';
import { eq, lt } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { linkPreviews } from './db/schema.ts';
import type { FileStore } from './files/store.ts';
import type { HostContext, HostFeature } from './host-feature.ts';
import { WebFetcher, type WebFetcherOptions } from './web-fetch.ts';

/** How long a fetched preview is reused before the page is fetched again. */
const PREVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * How long a preview nobody asked for is kept. It is fetched again after
 * PREVIEW_TTL_MS anyway, so dropping it changes no card; it only lets the
 * image it stored become unused.
 */
const STALE_PREVIEW_MS = 30 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
const MAX_HTML_BYTES = 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (compatible; AriadneLinkPreview/1.0)';

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, code: string) => {
      if (code.startsWith('#')) {
        const value =
          code[1] === 'x' || code[1] === 'X'
            ? parseInt(code.slice(2), 16)
            : parseInt(code.slice(1), 10);
        return value > 0 && value < 0x110000 ? String.fromCodePoint(value) : '';
      }
      return ENTITIES[code.toLowerCase()] ?? match;
    },
  );
}

const clean = (text: string | undefined, max: number) =>
  decodeEntities(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** Reads an attribute from one HTML tag's source. */
function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(
    `\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  ).exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

/** The first <title>'s text. Plain string search: a regex can take seconds here. */
function titleOf(html: string): string | undefined {
  const lower = html.toLowerCase();
  const open = lower.indexOf('<title');
  if (open < 0) return undefined;
  const start = lower.indexOf('>', open);
  if (start < 0) return undefined;
  const end = lower.indexOf('</title', start);
  if (end < 0) return undefined;
  return html.slice(start + 1, Math.min(end, start + 1 + 4096));
}

export interface PageMeta {
  title: string;
  description: string;
  siteName: string;
  imageUrl: string | undefined;
}

/** The title, description, site name and image a page declares about itself. */
export function parseMeta(html: string, pageUrl: string): PageMeta {
  const head = html.slice(0, 512 * 1024);
  const meta = new Map<string, string>();
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attribute(tag, 'property') ?? attribute(tag, 'name'))
      ?.toLowerCase()
      .trim();
    const content = attribute(tag, 'content');
    if (key && content !== undefined && !meta.has(key)) meta.set(key, content);
  }
  const titleTag = titleOf(head);
  const imageRaw = meta.get('og:image') ?? meta.get('twitter:image');
  let imageUrl: string | undefined;
  if (imageRaw) {
    try {
      const resolved = new URL(decodeEntities(imageRaw.trim()), pageUrl);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
        imageUrl = resolved.href;
      }
    } catch {
      // A broken image address: no image.
    }
  }
  return {
    title: clean(
      meta.get('og:title') ?? meta.get('twitter:title') ?? titleTag,
      300,
    ),
    description: clean(
      meta.get('og:description') ??
        meta.get('twitter:description') ??
        meta.get('description'),
      500,
    ),
    siteName: clean(meta.get('og:site_name'), 100),
    imageUrl,
  };
}

export interface LinkPreviewerOptions extends Pick<
  WebFetcherOptions,
  'allowAddress' | 'resolve'
> {
  db: WorkspaceDb;
  files: FileStore;
}

/** Fetches web pages for link cards, refusing private addresses. */
export class LinkPreviewer {
  #db: WorkspaceDb;
  #files: FileStore;
  #web: WebFetcher;

  constructor({ db, files, ...web }: LinkPreviewerOptions) {
    this.#db = db;
    this.#files = files;
    this.#web = new WebFetcher({ ...web, userAgent: USER_AGENT });
  }

  /** Drops previews last fetched more than 30 days before `at`. */
  forgetStale(at = new Date()): void {
    const cutoff = new Date(at.getTime() - STALE_PREVIEW_MS).toISOString();
    this.#db
      .delete(linkPreviews)
      .where(lt(linkPreviews.fetchedAt, cutoff))
      .run();
  }

  async preview(url: string): Promise<LinkPreview> {
    const cached = this.#db
      .select()
      .from(linkPreviews)
      .where(eq(linkPreviews.url, url))
      .get();
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < PREVIEW_TTL_MS) {
      return JSON.parse(cached.preview) as LinkPreview;
    }

    const fallback: LinkPreview = {
      url,
      title: '',
      description: '',
      siteName: '',
      image: null,
    };
    let preview = fallback;
    try {
      const page = await this.#fetch(
        url,
        MAX_HTML_BYTES,
        /text\/html|xhtml/,
        true,
      );
      if (page) {
        const meta = parseMeta(new TextDecoder().decode(page.body), page.url);
        preview = {
          url: page.url,
          title: meta.title,
          description: meta.description,
          siteName: meta.siteName,
          image: meta.imageUrl ? await this.#storeImage(meta.imageUrl) : null,
        };
      }
    } catch {
      // Unreachable or refused: keep the plain card.
    }
    // Only remember real answers, so a page that was down is tried again.
    if (preview !== fallback) {
      this.#db
        .insert(linkPreviews)
        .values({
          url,
          preview: JSON.stringify(preview),
          fetchedAt: new Date().toISOString(),
        })
        .onConflictDoUpdate({
          target: linkPreviews.url,
          set: {
            preview: JSON.stringify(preview),
            fetchedAt: new Date().toISOString(),
          },
        })
        .run();
    }
    return preview;
  }

  async #storeImage(url: string): Promise<string | null> {
    try {
      const image = await this.#fetch(url, MAX_FILE_BYTES, /^image\//);
      if (!image) return null;
      const type = sniffImageType(image.body);
      return type ? this.#files.put(type, image.body) : null;
    } catch {
      return null;
    }
  }

  /** The body of `url` when it is of the `wanted` type and not too large. */
  async #fetch(
    url: string,
    maxBytes: number,
    wanted: RegExp,
    /** Keep the first `maxBytes` of a longer body instead of giving up. */
    truncate = false,
  ): Promise<{ url: string; body: Uint8Array } | undefined> {
    const answer = await this.#web.get(url, {
      accept: 'text/html,image/*;q=0.8',
      wanted,
      maxBytes,
      timeoutMs: TIMEOUT_MS,
      truncate,
    });
    return answer.ok ? answer : undefined;
  }
}

/** Link cards: what a web link's page says about itself. */
export function linkFeature({
  workspace: { linkPreviewer },
}: HostContext): HostFeature<'links.preview'> {
  return {
    handlers: { 'links.preview': ({ url }) => linkPreviewer.preview(url) },
  };
}
