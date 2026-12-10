import { describe, expect, it, vi } from 'vitest';
import {
  cachedReleaseChangelog,
  fetchReleaseChangelog,
} from './release-changelog.ts';

const options = (
  fetch: (url: string, init?: RequestInit) => Promise<Response>,
) => ({
  version: '0.1.270',
  owner: 'thomasmuys',
  repo: 'ariadne',
  fetch: vi.fn(fetch),
});

describe('fetchReleaseChangelog', () => {
  it('follows GitHub to the release file and reads it', async () => {
    const o = options(async (url) =>
      url.startsWith('https://github.com/')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://objects.example/changelog' },
          })
        : Response.json({ builds: [] }),
    );
    await expect(fetchReleaseChangelog(o)).resolves.toEqual({ builds: [] });
    expect(o.fetch.mock.calls[0]?.[0]).toBe(
      'https://github.com/thomasmuys/ariadne/releases/download/build-270/changelog.json',
    );
    expect(o.fetch.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('gives nothing for a release without the file or a bad version', async () => {
    const o = options(async () => new Response('Not Found', { status: 404 }));
    await expect(fetchReleaseChangelog(o)).resolves.toBeUndefined();
    await expect(
      fetchReleaseChangelog({ ...o, version: '../x' }),
    ).resolves.toBeUndefined();
    await expect(
      fetchReleaseChangelog({ ...o, version: 42 }),
    ).resolves.toBeUndefined();
  });

  it('refuses a plain-http redirect, an error answer and a huge file', async () => {
    const http = options(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://objects.example/changelog' },
        }),
    );
    await expect(fetchReleaseChangelog(http)).rejects.toThrow('502');
    const down = options(async () => new Response('', { status: 503 }));
    await expect(fetchReleaseChangelog(down)).rejects.toThrow('503');
    const huge = options(async () => new Response('x'.repeat(3 * 1024 * 1024)));
    await expect(fetchReleaseChangelog(huge)).rejects.toThrow('too large');
  });
});

describe('cachedReleaseChangelog', () => {
  it('asks once per build, and again after a failure', async () => {
    let fail = true;
    const load = vi.fn(async (version: string) => {
      if (fail) throw new Error('offline');
      return { version };
    });
    const get = cachedReleaseChangelog(load);
    await expect(get('0.1.8')).rejects.toThrow('offline');
    fail = false;
    await expect(get('0.1.8')).resolves.toEqual({ version: '0.1.8' });
    await get('0.1.8');
    expect(load).toHaveBeenCalledTimes(2);
    await expect(get(7)).resolves.toBeUndefined();
  });

  it('reads a broken file as not published', async () => {
    const o = options(async () => new Response('{ not json'));
    await expect(fetchReleaseChangelog(o)).resolves.toBeUndefined();
  });
});
