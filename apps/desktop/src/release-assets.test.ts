import { describe, expect, it } from 'vitest';
import { fetchAsset, type Fetch } from './release-assets.ts';

/**
 * Electron's `net.fetch` as it behaves on a redirect: it follows one by
 * default and fails with "Redirect was cancelled" under `redirect: 'manual'`,
 * where Node's fetch would hand the redirect back.
 */
const netFetch: Fetch = async (url, init) => {
  if (url === 'https://github.com/o/r/releases/download/build-1/a.json') {
    if (init?.redirect === 'manual') throw new Error('Redirect was cancelled');
    return Response.json({ from: 'https://objects.example/signed' });
  }
  return new Response(null, { status: 404 });
};

describe('fetchAsset', () => {
  it('reaches the file through the redirect to signed storage', async () => {
    const response = await fetchAsset(
      netFetch,
      'https://github.com/o/r/releases/download/build-1/a.json',
      { accept: 'application/octet-stream' },
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      from: 'https://objects.example/signed',
    });
  });
});
