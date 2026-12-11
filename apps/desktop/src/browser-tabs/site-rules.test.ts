import { describe, expect, it } from 'vitest';
import { cleanSite, MAX_SITE_TEXT, profileForLink } from './site-rules.ts';

describe('cleanSite', () => {
  it('keeps a host or a wildcard host, lowercase', () => {
    expect(cleanSite(' Contoso.com ')).toBe('contoso.com');
    expect(cleanSite('*.Contoso.com')).toBe('*.contoso.com');
    expect(cleanSite('mail.contoso.com.')).toBe('mail.contoso.com');
  });

  it('takes the host of a whole address', () => {
    expect(cleanSite('https://Mail.Contoso.com/inbox?x=1')).toBe(
      'mail.contoso.com',
    );
    expect(cleanSite('contoso.com/path#top')).toBe('contoso.com');
    expect(cleanSite('https://me@a.com:8080/x')).toBe('a.com');
    expect(cleanSite('http://[::1]:80/')).toBe('[::1]');
    expect(cleanSite('a.com..')).toBe('a.com');
  });

  it('writes other scripts as URLs do', () => {
    expect(cleanSite('bücher.example')).toBe('xn--bcher-kva.example');
  });

  it('refuses what names no site', () => {
    for (const text of [
      '',
      '   ',
      '*',
      '*.',
      'a.*.com',
      '**.com',
      'user@contoso.com',
      'contoso.com:8080',
      'not a site',
      'x'.repeat(MAX_SITE_TEXT + 1),
      // Most of the web, or an address, behind one wildcard.
      '*.com',
      '*.1.2.3.4',
      '*.[::1]',
      // Longer than DNS allows once written as URLs do.
      `${'a'.repeat(64)}.com`,
      `${'a'.repeat(60)}.`.repeat(5) + 'com',
      `${'東'.repeat(60)}.com`.repeat(4),
    ]) {
      expect(cleanSite(text), text).toBeUndefined();
    }
  });
});

describe('profileForLink', () => {
  const rules = [
    { site: '*.contoso.com', profile: 'work' },
    { site: 'mail.contoso.com', profile: 'mail' },
    { site: '*.mail.contoso.com', profile: 'deep' },
    { site: 'fabrikam.com', profile: 'client' },
  ];

  it('picks the closest rule', () => {
    expect(profileForLink('https://contoso.com/', rules)).toBe('work');
    expect(profileForLink('https://docs.contoso.com/a', rules)).toBe('work');
    expect(profileForLink('https://mail.contoso.com/', rules)).toBe('mail');
    expect(profileForLink('https://x.mail.contoso.com/', rules)).toBe('deep');
    expect(profileForLink('http://fabrikam.com/', rules)).toBe('client');
  });

  it('leaves links no rule covers', () => {
    expect(profileForLink('https://www.fabrikam.com/', rules)).toBeUndefined();
    expect(profileForLink('https://notcontoso.com/', rules)).toBeUndefined();
    expect(profileForLink('not a link', rules)).toBeUndefined();
  });
});
