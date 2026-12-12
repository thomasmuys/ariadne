import { lookup as dnsLookup } from 'node:dns/promises';
import {
  Agent as HttpAgent,
  request as httpRequest,
  type IncomingMessage,
} from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const MAX_REDIRECTS = 5;

/** Addresses the host must never fetch for the user: this machine and private networks. */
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

/** Resolves a host name to its addresses. */
type Resolver = (
  hostname: string,
) => Promise<{ address: string; family: number }[]>;

export interface WebFetcherOptions {
  /**
   * Whether a fetch may connect to `address` for `hostname`. Defaults to
   * public addresses only; tests swap it to reach a server on this machine.
   */
  allowAddress?: (hostname: string, address: string) => boolean;
  /** Name lookup, swappable for tests. */
  resolve?: Resolver;
  userAgent: string;
}

export interface WebRequest {
  /** The `accept` header. */
  accept: string;
  /** The content types taken; anything else is refused. */
  wanted: RegExp;
  maxBytes: number;
  timeoutMs: number;
  /** Keep the first `maxBytes` of a longer body instead of refusing it. */
  truncate?: boolean;
}

/** What a POST got: done, or the status it was refused with. */
export type PostAnswer = { ok: true } | { ok: false; status: number };

/** What a fetch got: the body, or why it was refused. */
export type WebAnswer =
  | { ok: true; url: string; body: Uint8Array }
  | { ok: false; refused: 'status'; status: number }
  | { ok: false; refused: 'type' | 'size' | 'redirects' };

/**
 * GETs web addresses for the user, refusing this machine and private
 * networks. The address check runs inside each connection's own name lookup,
 * so a name can't resolve to a public address for a check and a private one
 * for the connection (DNS rebinding). Throws when it cannot connect.
 */
export class WebFetcher {
  readonly #lookup: LookupFunction;
  readonly #userAgent: string;

  constructor({
    allowAddress = (_host, address) => isPublicAddress(address),
    resolve = (hostname) => dnsLookup(hostname, { all: true }),
    userAgent,
  }: WebFetcherOptions) {
    this.#lookup = guardedLookup(resolve, allowAddress);
    this.#userAgent = userAgent;
  }

  /** Follows redirects by hand, checking every hop. */
  async get(start: string, request: WebRequest): Promise<WebAnswer> {
    let url = new URL(start);
    const signal = AbortSignal.timeout(request.timeoutMs);
    const headers = {
      'user-agent': this.#userAgent,
      accept: request.accept,
      'accept-encoding': 'identity',
    };
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await send(url, {
        method: 'GET',
        lookup: this.#lookup,
        signal,
        headers,
      });
      const { statusCode = 0, headers: answer } = response;
      if (statusCode >= 300 && statusCode < 400 && answer.location) {
        // Only the body is skipped: a reset socket must not crash the host.
        response.on('error', () => {});
        response.resume();
        const next = new URL(answer.location, url);
        // A link can carry a secret (a calendar's), so never drop to http.
        if (url.protocol === 'https:' && next.protocol !== 'https:') {
          return { ok: false, refused: 'redirects' };
        }
        url = next;
        continue;
      }
      const refused = refusal(response, request);
      if (refused) {
        response.destroy();
        return refused;
      }
      const body = await readCapped(response, request);
      return body
        ? { ok: true, url: url.href, body }
        : { ok: false, refused: 'size' };
    }
    return { ok: false, refused: 'redirects' };
  }

  /**
   * POSTs a form to an https address, once and with nothing of the user's
   * (no cookies or sign-in), as a one-click unsubscribe asks (RFC 8058).
   * Redirects are not followed: only a 2xx answer counts as done. Throws
   * when it cannot connect.
   */
  async post(
    url: string,
    { form, timeoutMs }: { form: string; timeoutMs: number },
  ): Promise<PostAnswer> {
    const target = new URL(url);
    if (target.protocol !== 'https:') throw new Error('Not an https link');
    const body = Buffer.from(form);
    const response = await send(target, {
      method: 'POST',
      lookup: this.#lookup,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'user-agent': this.#userAgent,
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
      body,
    });
    // Only the status counts: a reset socket must not crash the host.
    response.on('error', () => {});
    response.resume();
    const { statusCode = 0 } = response;
    return statusCode >= 200 && statusCode < 300
      ? { ok: true }
      : { ok: false, status: statusCode };
  }
}

/** Why an answer is not taken, judged from its head. */
function refusal(
  { statusCode = 0, headers }: IncomingMessage,
  { wanted, maxBytes, truncate }: WebRequest,
): WebAnswer | undefined {
  if (statusCode !== 200)
    return { ok: false, refused: 'status', status: statusCode };
  if (!wanted.test(headers['content-type'] ?? '')) {
    return { ok: false, refused: 'type' };
  }
  if (!truncate && Number(headers['content-length'] ?? 0) > maxBytes) {
    return { ok: false, refused: 'size' };
  }
  return undefined;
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

/** One request over http or https, connecting only through `lookup`. */
async function send(
  url: URL,
  {
    method,
    lookup,
    signal,
    headers,
    body,
  }: {
    method: 'GET' | 'POST';
    lookup: LookupFunction;
    signal: AbortSignal;
    headers: Record<string, string>;
    body?: Buffer;
  },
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
    const open = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = open(url, {
      method,
      agent: url.protocol === 'https:' ? httpsAgent : httpAgent,
      signal,
      lookup,
      headers,
    });
    request.on('response', resolve);
    request.on('error', reject);
    request.end(body);
  });
}

/**
 * Reads a body of at most `maxBytes`. A longer one is cut off there when
 * `truncate` is set (enough for a page's head), and refused otherwise (a cut
 * image would be broken).
 */
async function readCapped(
  body: IncomingMessage,
  { maxBytes, truncate = false }: WebRequest,
): Promise<Uint8Array | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    if (size + chunk.length > maxBytes) {
      body.destroy();
      if (!truncate) return undefined;
      chunks.push(chunk.subarray(0, maxBytes - size));
      break;
    }
    chunks.push(chunk);
    size += chunk.length;
  }
  return new Uint8Array(Buffer.concat(chunks));
}
