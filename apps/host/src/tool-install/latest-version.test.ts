import { describe, expect, it } from 'vitest';
import { isNewer, latestVersions, type Fetch } from './latest-version.ts';

describe('isNewer', () => {
  it('compares release numbers, not text', () => {
    expect(isNewer('2.1.10', '2.1.9')).toBe(true);
    expect(isNewer('0.180.0', '0.175.3')).toBe(true);
    expect(isNewer('1.0.0', '1.0.0')).toBe(false);
    expect(isNewer('2.1.3', '2.1.10')).toBe(false);
    expect(isNewer('3.0.0', '2.99.99')).toBe(true);
  });

  it('counts a release as newer than its pre-release, never the other way', () => {
    expect(isNewer('1.2.0', '1.2.0-beta.1')).toBe(true);
    expect(isNewer('1.2.0-beta.1', '1.2.0')).toBe(false);
  });

  it('offers nothing for a version it cannot read', () => {
    expect(isNewer('next', '1.0.0')).toBe(false);
    expect(isNewer('2.0.0', 'unknown')).toBe(false);
  });
});

describe('latestVersions', () => {
  const answer = (body: string, status = 200) =>
    Promise.resolve(new Response(body, { status }));

  it("reads npm's latest version once and keeps it for a while", async () => {
    const urls: string[] = [];
    let now = 0;
    const fetch: Fetch = (url) => {
      urls.push(url);
      return answer('{"name":"@openai/codex","version":"0.180.0"}');
    };
    const latest = latestVersions(fetch, () => now);
    expect(await latest('codex')).toBe('0.180.0');
    expect(await latest('codex')).toBe('0.180.0');
    expect(urls).toEqual(['https://registry.npmjs.org/@openai/codex/latest']);
    now += 7 * 60 * 60 * 1000;
    await latest('codex');
    expect(urls).toHaveLength(2);
  });

  it('answers undefined when npm fails or says something odd', async () => {
    const latest = latestVersions((url) =>
      url.includes('claude-code')
        ? answer('not found', 404)
        : url.includes('gemini')
          ? answer('{"version":"<script>"}')
          : Promise.reject(new Error('offline')),
    );
    expect(await latest('claude')).toBeUndefined();
    expect(await latest('gemini')).toBeUndefined();
    expect(await latest('codex')).toBeUndefined();
  });

  it('asks again sooner after a failure', async () => {
    let now = 0;
    let calls = 0;
    const latest = latestVersions(
      () => {
        calls += 1;
        return Promise.reject(new Error('offline'));
      },
      () => now,
    );
    await latest('gemini');
    now += 11 * 60 * 1000;
    await latest('gemini');
    expect(calls).toBe(2);
  });
});

describe('latestVersions, with a long answer', () => {
  it('stops reading an answer that is far too long', async () => {
    const latest = latestVersions(() =>
      Promise.resolve(
        new Response(`{"version":"1.0.0","x":"${'x'.repeat(300_000)}"}`),
      ),
    );
    expect(await latest('codex')).toBeUndefined();
  });
});
