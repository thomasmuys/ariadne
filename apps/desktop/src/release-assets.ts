/** Reads files attached to the app's public GitHub releases, without a token. */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * GitHub answers an asset request with a redirect to signed storage: follow
 * it only to an `https:` address, asking for the file alone.
 */
export async function fetchAsset(
  fetch: Fetch,
  url: string,
  headers: Record<string, string>,
): Promise<Response> {
  const first = await fetch(url, { headers, redirect: 'manual' });
  const location = first.headers.get('location');
  if (first.status < 300 || first.status >= 400 || !location) return first;
  const target = new URL(location, url);
  if (target.protocol !== 'https:') return new Response(null, { status: 502 });
  return fetch(target.href, {
    headers: { accept: 'application/octet-stream' },
  });
}

/** Reads a response body as text, refusing more than `max` bytes. */
export async function readCapped(
  response: Response,
  max: number,
): Promise<string> {
  if (!response.body) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw new Error('Response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
