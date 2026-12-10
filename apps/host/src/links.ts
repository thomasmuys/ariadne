import {
  MAX_FILE_BYTES,
  sniffImageType,
  type LinkPreview,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { lookup as dnsLookup } from 'node:dns/promises';
import {
  Agent as HttpAgent,
  request as httpRequest,
  type IncomingMessage,
} from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import type { WorkspaceDb } from './db/index.ts';
import { linkPreviews } from './db/schema.ts';
import type { FileStore } from './files.ts';
import type { HostContext, HostFeature } from './host-feature.ts';

/** How long a fetched preview is reused before the page is fetched again. */
const PREVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
const MAX_HTML_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'Mozilla/5.0 (compatible; AriadneLinkPreview/1.0)';

/** Addresses a link preview must never reach: this machine and private networks. */
const PRIVATE = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 96],
  ['::1', 128],
  ['64:ff9b:1::', 48],
  ['2001::', 32],
  ['2002::', 16],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv6');
}

const MAPPED = new BlockList();
MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6');

/** True for an address on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  // IPv4-mapped IPv6 (::ffff:7f00:1 is 127.0.0.1). Public sites never
  // publish these, so refuse them all rather than decode them.
  if (family === 6 && MAPPED.check(address, 'ipv6')) return false;
  return !PRIVATE.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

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

/** Resolves a host name to its addresses. */
export type Resolver = (
  hostname: string,
) => Promise<{ address: string; family: number }[]>;

export interface LinkPreviewerOptions {
  db: WorkspaceDb;
  files: FileStore;
  /**
   * Whether a fetch may connect to `address` for `hostname`. Defaults to
   * public addresses only; tests swap it to reach a server on this machine.
   */
  allowAddress?: (hostname: string, address: string) => boolean;
  /** Name lookup, swappable for tests. */
  resolve?: Resolver;
}

/** Fetches web pages for link cards, refusing private addresses. */
export class LinkPreviewer {
  #db: WorkspaceDb;
  #files: FileStore;
  #lookup: LookupFunction;

  constructor({
    db,
    files,
    allowAddress = (_host, address) => isPublicAddress(address),
    resolve = (hostname) => dnsLookup(hostname, { all: true }),
  }: LinkPreviewerOptions) {
    this.#db = db;
    this.#files = files;
    this.#lookup = guardedLookup(resolve, allowAddress);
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

  /**
   * GETs a URL, following redirects by hand. The address check runs inside
   * each connection's own name lookup, so a name can't resolve to a public
   * address for a check and a private one for the connection. Returns
   * undefined when the answer is not the wanted type or is too large.
   */
  async #fetch(
    start: string,
    maxBytes: number,
    wanted: RegExp,
    /** Keep the first `maxBytes` of a longer body instead of giving up. */
    truncate = false,
  ): Promise<{ url: string; body: Uint8Array } | undefined> {
    let url = new URL(start);
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await get(url, this.#lookup, signal);
      const { statusCode = 0, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        response.resume();
        url = new URL(headers.location, url);
        continue;
      }
      const type = headers['content-type'] ?? '';
      const length = Number(headers['content-length'] ?? 0);
      if (
        statusCode !== 200 ||
        !wanted.test(type) ||
        (!truncate && length > maxBytes)
      ) {
        response.destroy();
        return undefined;
      }
      const body = await readCapped(response, maxBytes, truncate);
      return body ? { url: url.href, body } : undefined;
    }
    return undefined;
  }
}

/** A name lookup that fails unless every address is allowed. */
function guardedLookup(
  resolve: Resolver,
  allow: (hostname: string, address: string) => boolean,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        if (
          addresses.length === 0 ||
          !addresses.every((a) => allow(hostname, a.address))
        ) {
          callback(
            Object.assign(new Error(`Refusing to connect to ${hostname}`), {
              code: 'EACCES',
            }),
            '',
            0,
          );
          return;
        }
        if (options.all) {
          (callback as unknown as (e: null, a: typeof addresses) => void)(
            null,
            addresses,
          );
        } else {
          callback(null, addresses[0]!.address, addresses[0]!.family);
        }
      },
      (error: unknown) => callback(error as NodeJS.ErrnoException, '', 0),
    );
  };
}

/**
 * Agents of our own: a shared pool could hand over a socket that some other
 * code opened without the guard, and the global agent may use a proxy.
 */
const httpAgent = new HttpAgent({ keepAlive: false });
const httpsAgent = new HttpsAgent({ keepAlive: false });

/** One GET over http or https, connecting only through `lookup`. */
async function get(
  url: URL,
  lookup: LookupFunction,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Not a web link');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Node skips name lookup for an address typed into the link: check it
  // before any connection is made.
  if (isIP(host)) {
    await new Promise<void>((resolve, reject) =>
      lookup(host, { all: true }, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
  }
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(url, {
      method: 'GET',
      agent: url.protocol === 'https:' ? httpsAgent : httpAgent,
      signal,
      lookup,
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,image/*;q=0.8',
        'accept-encoding': 'identity',
      },
    });
    request.on('response', resolve);
    request.on('error', reject);
    request.end();
  });
}

/**
 * Reads a body of at most `max` bytes. A longer one is cut off there when
 * `truncate` is set (enough for a page's head), and refused otherwise (a cut
 * image would be broken).
 */
async function readCapped(
  body: IncomingMessage,
  max: number,
  truncate: boolean,
): Promise<Uint8Array | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    if (size + chunk.length > max) {
      body.destroy();
      if (!truncate) return undefined;
      chunks.push(chunk.subarray(0, max - size));
      break;
    }
    chunks.push(chunk);
    size += chunk.length;
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** Link cards: what a web link's page says about itself. */
export function linkFeature({
  workspace: { linkPreviewer },
}: HostContext): HostFeature<'links.preview'> {
  return {
    handlers: { 'links.preview': ({ url }) => linkPreviewer.preview(url) },
  };
}
