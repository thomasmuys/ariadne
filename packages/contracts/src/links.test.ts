import { describe, expect, it } from 'vitest';
import { outsideLink } from './links.ts';

describe('outsideLink', () => {
  it('opens web pages in a browser and mail addresses in the mail app', () => {
    expect(outsideLink('https://example.com/a?b=1#c')).toEqual({
      kind: 'web',
      url: 'https://example.com/a?b=1#c',
    });
    expect(outsideLink('http://example.com')).toEqual({
      kind: 'web',
      url: 'http://example.com/',
    });
    expect(
      outsideLink('mailto:a@example.com?subject=Hi&cc=b@example.com'),
    ).toEqual({
      kind: 'mail',
      url: 'mailto:a@example.com?subject=Hi',
    });
  });

  it('opens nothing else', () => {
    for (const link of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<b>hi</b>',
      'ariadne-file://files/1',
      'chrome://settings',
      'https://user:pw@example.com/',
      `https://example.com/${'a'.repeat(3_000)}`,
      'not a link',
    ])
      expect(outsideLink(link)).toBeUndefined();
  });
});
