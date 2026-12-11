/** Reads files attached to the app's public GitHub releases, without a token. */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * GitHub answers an asset request with a redirect to signed storage, which
 * the fetch follows. Electron's `net.fetch` cannot hand back a redirect
 * itself: with `redirect: 'manual'` it fails every request with "Redirect
 * was cancelled", so the redirect is never stepped through by hand.
 */
export function fetchAsset(
  fetch: Fetch,
  url: string,
  headers: Record<string, string>,
): Promise<Response> {
  return fetch(url, { headers, redirect: 'follow' });
}

/** Reads a response body as text, refusing more than `max` bytes. */
export async function readCapped(
  response: Response,
  max: number,
): Promise<string> {
  return (await readCappedBytes(response, max)).toString('utf8');
}

/** Reads a response body, refusing more than `max` bytes. */
export async function readCappedBytes(
  response: Response,
  max: number,
): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw new Error('Response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
