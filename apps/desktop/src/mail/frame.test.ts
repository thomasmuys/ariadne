import { mailLinkUrl } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { mailNavigation, mailPage, mailPolicy } from './frame.ts';

describe('mailPolicy', () => {
  it('loads nothing from the web until the user asks for images', () => {
    const policy = mailPolicy(false);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain('img-src data:;');
    expect(policy).not.toContain('script-src');
    expect(policy).toMatch(/sandbox$/);
    expect(mailPolicy(true)).toContain('img-src data: https: http:;');
  });
});

describe('mailNavigation', () => {
  const frame = 'ariadne-mail://message/3';

  it('opens a clicked web link outside the app', () => {
    expect(mailNavigation(frame, mailLinkUrl('https://example.com/'))).toEqual({
      kind: 'open',
      url: 'https://example.com/',
    });
  });

  it('lets a message frame show messages and nothing else', () => {
    expect(mailNavigation(frame, 'ariadne-mail://message/3?images=1')).toEqual({
      kind: 'allow',
    });
    expect(mailNavigation(frame, 'https://example.com/')).toEqual({
      kind: 'block',
    });
    expect(mailNavigation(frame, mailLinkUrl('javascript:alert(1)'))).toEqual({
      kind: 'block',
    });
  });

  it('leaves other frames alone', () => {
    expect(
      mailNavigation(
        'https://www.youtube-nocookie.com/embed/x',
        'https://example.com/',
      ),
    ).toEqual({ kind: 'allow' });
    expect(mailNavigation(undefined, 'https://example.com/')).toEqual({
      kind: 'allow',
    });
  });
});

describe('mailPage', () => {
  it('shows text-only mail as escaped text', () => {
    const page = mailPage({
      html: null,
      text: '<script>alert(1)</script> & "x"',
    });
    expect(page).toContain(
      '&#60;script&#62;alert(1)&#60;/script&#62; &#38; &#34;x&#34;',
    );
    expect(page).not.toContain('<script>');
  });

  it('puts sanitised HTML in a light page', () => {
    expect(mailPage({ html: '<p>Hi</p>', text: 'Hi' })).toContain(
      '<body><p>Hi</p></body>',
    );
  });
});
