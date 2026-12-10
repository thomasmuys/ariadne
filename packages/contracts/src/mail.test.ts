import { describe, expect, it } from 'vitest';
import { mailFromUrl, mailLinkTarget, mailLinkUrl, mailUrl } from './mail.ts';

describe('mail URLs', () => {
  it('reads back a message address with and without images', () => {
    expect(mailUrl(12, false)).toBe('ariadne-mail://message/12');
    expect(mailFromUrl(mailUrl(12, false))).toEqual({ id: 12, images: false });
    expect(mailFromUrl(mailUrl(12, true))).toEqual({ id: 12, images: true });
  });

  it('refuses anything else', () => {
    for (const url of [
      'ariadne-mail://message/',
      'ariadne-mail://message/1x',
      'ariadne-mail://message/0',
      'ariadne-mail://message/../1',
      'ariadne-artifact://artifact/1',
      'https://example.com/message/1',
    ])
      expect(mailFromUrl(url)).toBeUndefined();
  });

  it('carries a link through the scheme and only gives back web and mailto ones', () => {
    expect(mailLinkTarget(mailLinkUrl('https://example.com/a?b=1&c=ü#d'))).toBe(
      'https://example.com/a?b=1&c=%C3%BC#d',
    );
    expect(mailLinkTarget(mailLinkUrl('mailto:a@example.com'))).toBe(
      'mailto:a@example.com',
    );
    expect(mailLinkTarget(mailLinkUrl('javascript:alert(1)'))).toBeUndefined();
    expect(mailLinkTarget(mailLinkUrl('file:///etc/passwd'))).toBeUndefined();
    expect(mailLinkTarget('ariadne-mail://link/?to=%E0%A4%A')).toBeUndefined();
  });
});

describe('mailLinkTarget', () => {
  it('keeps only the address, subject and body of a mailto link', () => {
    expect(
      mailLinkTarget(
        mailLinkUrl(
          'mailto:a@example.com?subject=Hi&attach=/etc/passwd&cc=b@example.com',
        ),
      ),
    ).toBe('mailto:a@example.com?subject=Hi');
  });

  it('refuses web links with a user name in them, and very long ones', () => {
    expect(
      mailLinkTarget(mailLinkUrl('https://user:pw@example.com/')),
    ).toBeUndefined();
    expect(
      mailLinkTarget(mailLinkUrl(`https://example.com/${'a'.repeat(3_000)}`)),
    ).toBeUndefined();
  });
});
