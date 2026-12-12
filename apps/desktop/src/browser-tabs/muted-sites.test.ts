import { describe, expect, it } from 'vitest';
import { MutedSites } from './muted-sites.ts';

describe('MutedSites', () => {
  it('keeps the 500 most recent hosts and tells listeners about the one it drops', () => {
    const sites = new MutedSites();
    const changed: string[] = [];
    sites.onChange((site) => changed.push(site));
    for (let at = 0; at <= 500; at++) sites.set(`site-${at}.example`, true);
    expect(sites.has('site-0.example')).toBe(false);
    expect(sites.has('site-1.example')).toBe(true);
    expect(sites.has('site-500.example')).toBe(true);
    // Its tabs hear about the host that lost its rule, then about the new one.
    expect(changed.slice(-2)).toEqual(['site-0.example', 'site-500.example']);
  });
});
