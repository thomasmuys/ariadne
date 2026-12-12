import { describe, expect, it } from 'vitest';
import { MailNew, MailReplySend, isMailAddress } from './mail.ts';
import {
  messageIdFromLink,
  messageLinkHref,
  mailFromUrl,
  mailLinkTarget,
  mailLinkUrl,
  mailUrl,
} from './mail-urls.ts';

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

describe('links from pages to messages', () => {
  it('reads back a Message-ID, with characters that would end a Markdown link', () => {
    for (const id of [
      '<abc.123@mail.example.com>',
      "<a(b)c[d]e!*'%20@x>",
      '<héllo+tag@example.com>',
    ]) {
      const href = messageLinkHref(id);
      expect(href).toMatch(/^ariadne:mail\/[^\s()[\]]+$/);
      expect(messageIdFromLink(href)).toBe(id);
    }
    expect(messageLinkHref('<a(b)@x>')).toBe('ariadne:mail/a%28b%29%40x');
  });

  it('refuses links that are not a Message-ID', () => {
    for (const href of [
      'ariadne:mail/',
      'ariadne:mail/%E0%A4%A',
      'ariadne:mail/a%3Eb',
      'ariadne:mail/a%20b',
      `ariadne:mail/${'a'.repeat(251)}`,
      'ariadne:page/abc',
    ])
      expect(messageIdFromLink(href)).toBeUndefined();
  });
});

describe('new mail', () => {
  it('takes plain addresses and refuses ones that could name another', () => {
    expect(isMailAddress('ann@example.com')).toBe(true);
    for (const bad of [
      'ann',
      'ann@',
      'ann@example.com, bo@example.com',
      'Ann <ann@example.com>',
      'ann@example.com\r\nBcc: x@y.z',
      '"a b"@example.com',
      'ann\x00@example.com',
      'ann@example.com\x7f',
      `${'a'.repeat(320)}@example.com`,
    ])
      expect(isMailAddress(bad)).toBe(false);
  });

  it('keeps one bounded, single-line name per validated recipient', () => {
    const mail = {
      to: ['Ann\r\nLee <ann@example.com>'],
      cc: ['x'.repeat(600) + ' <bo@example.com>'],
      bcc: [],
      subject: '',
      text: 'Hi',
    };
    expect(MailNew.parse(mail)).toMatchObject({
      to: ['Ann Lee <ann@example.com>'],
      cc: ['x'.repeat(500) + ' <bo@example.com>'],
    });
    for (const entry of [
      'Ann <ann@example.com>, Bo <bo@example.com>',
      'Ann <a@b,evil@example.com>',
      'Ann <a@b>\r\nBcc: other@example.com',
    ])
      expect(MailNew.safeParse({ ...mail, to: [entry] }).success).toBe(false);
  });

  it('needs an address and some text', () => {
    const ok = {
      to: ['ann@example.com'],
      cc: [],
      bcc: [],
      subject: '',
      text: 'Hi',
    };
    expect(MailNew.safeParse(ok).success).toBe(true);
    expect(MailNew.safeParse({ ...ok, to: [] }).success).toBe(false);
    expect(MailNew.safeParse({ ...ok, to: ['nope'] }).success).toBe(false);
    expect(MailNew.safeParse({ ...ok, cc: ['nope'] }).success).toBe(false);
    expect(MailNew.safeParse({ ...ok, text: '  ' }).success).toBe(false);
    // Only Bcc is still someone to send to.
    expect(
      MailNew.safeParse({ ...ok, to: [], bcc: ['bo@example.com'] }).success,
    ).toBe(true);
  });

  it('counts To, Cc and Bcc together against the cap', () => {
    const many = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, at) => `${prefix}${at}@example.com`);
    const send = {
      id: 1,
      kind: 'replyAll' as const,
      to: many('to', 30),
      cc: many('cc', 20),
      bcc: [],
      text: 'Hi',
    };
    expect(MailReplySend.safeParse(send).success).toBe(true);
    expect(
      MailReplySend.safeParse({ ...send, bcc: ['one@example.com'] }).success,
    ).toBe(false);
  });

  it('lets a forward go without words, but not a reply', () => {
    const send = {
      id: 1,
      to: ['ann@example.com'],
      cc: [],
      bcc: [],
      text: ' ',
    };
    expect(MailReplySend.safeParse({ ...send, kind: 'forward' }).success).toBe(
      true,
    );
    expect(MailReplySend.safeParse({ ...send, kind: 'reply' }).success).toBe(
      false,
    );
  });
});
