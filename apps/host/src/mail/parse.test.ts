import { mailLinkUrl } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { oneLine, parseBody, parseHeaders, safeHtml } from './parse.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

const message = (headers: string, body: string) =>
  Buffer.from(`${headers}\r\n\r\n${body}`.replace(/\r?\n/g, '\r\n'));

describe('oneLine', () => {
  it('puts a header on one line without control or bidi characters', () => {
    expect(oneLine('Pay‮exe.pdf\r\n  now\u0007')).toBe('Pay exe.pdf now');
  });

  it('caps a long value', () => {
    expect(oneLine('x'.repeat(10_000))).toHaveLength(500);
  });
});

describe('parseHeaders', () => {
  it('decodes the sender, an encoded subject and the date', async () => {
    const headers = await parseHeaders(
      message(
        'From: =?UTF-8?Q?Ren=C3=A9e?= <renee@example.com>\nSubject: =?UTF-8?B?SMOpbGxv?=\nDate: Wed, 09 Dec 2026 10:00:00 +0000',
        '',
      ),
    );
    expect(headers).toEqual({
      from: { name: 'Renée', address: 'renee@example.com' },
      subject: 'Héllo',
      date: new Date('2026-12-09T10:00:00.000Z'),
      messageId: undefined,
      inReplyTo: undefined,
      references: [],
      recipients: '',
    });
  });

  it('reads what ties a message to its conversation, and who it went to', async () => {
    const headers = await parseHeaders(
      message(
        [
          'From: Bob <bob@example.com>',
          'To: Ann <ann@example.com>, cid@example.com',
          'Cc: Dee <dee@example.com>',
          'Subject: Re: Plan',
          'Message-ID: <c@example.com>',
          "In-Reply-To: <b@example.com> (Ann's message)",
          'References: <a@example.com> <b@example.com>',
        ].join('\n'),
        '',
      ),
    );
    expect(headers).toMatchObject({
      messageId: '<c@example.com>',
      inReplyTo: '<b@example.com>',
      references: ['<a@example.com>', '<b@example.com>'],
      recipients:
        'Ann <ann@example.com>, cid@example.com, Dee <dee@example.com>',
    });
  });

  it('leaves out a date it cannot read', async () => {
    const headers = await parseHeaders(message('Date: someday', ''));
    expect(headers.date).toBeUndefined();
    expect(headers.from).toEqual({ name: '', address: '' });
  });
});

describe('safeHtml', () => {
  it('drops scripts, handlers, frames and forms', () => {
    const { html } = safeHtml(
      '<p onclick="steal()">Hi<script>alert(1)</script></p><iframe src="https://x.test"></iframe><form action="https://x.test"><input name="a"></form><svg onload="x()"></svg>',
    );
    expect(html).toBe('<p>Hi</p>');
  });

  it('sends web and mailto links through the app and drops other links', () => {
    const { html } = safeHtml(
      '<a href="https://example.com/a?b=1">web</a><a href="javascript:alert(1)">js</a><a href="mailto:a@example.com">mail</a><a href="ariadne-mail://message/1">own</a>',
    );
    expect(html).toBe(
      `<a href="${mailLinkUrl('https://example.com/a?b=1')}">web</a><a>js</a><a href="${mailLinkUrl('mailto:a@example.com')}">mail</a><a>own</a>`,
    );
  });

  it('notices pictures from the web in images and styles', () => {
    expect(safeHtml('<img src="https://t.example/p.gif">').remoteImages).toBe(
      true,
    );
    expect(
      safeHtml('<div style="background: url( \'//t.example/p.gif\')">x</div>')
        .remoteImages,
    ).toBe(true);
    expect(
      safeHtml('<style>.a { background: url(https://t.example/p.gif) }</style>')
        .remoteImages,
    ).toBe(true);
    expect(
      safeHtml('<img src="data:image/png;base64,AAAA"><p>Hi</p>').remoteImages,
    ).toBe(false);
  });

  it('lets no live link out through a style or an svg', () => {
    const { html } = safeHtml(
      '<style></style><a href="https://x.example/">a</a><svg><style><a href="https://y.example/">b</a></style></svg>',
    );
    expect(html).not.toMatch(/href="https?:/);
  });

  it('keeps inline styles and tables, which mail is laid out with', () => {
    const { html } = safeHtml(
      '<table width="600" cellpadding="0"><tr><td style="color: red" align="center">Hi</td></tr></table>',
    );
    expect(html).toBe(
      '<table width="600" cellpadding="0"><tr><td style="color: red" align="center">Hi</td></tr></table>',
    );
  });

  it('stays fast on a long run of unclosed urls in a style', () => {
    expect(
      typicalMs(() => {
        safeHtml(`<p style="${'url(   '.repeat(50_000)}">x</p>`);
      }),
    ).toBeLessThan(2_000);
  });
});

describe('parseBody', () => {
  it('reads the text and the safe HTML of a message, leaving files out', async () => {
    const body = await parseBody(
      message(
        [
          'From: a@example.com',
          'To: Me <me@example.com>, You <you@example.com>',
          'Content-Type: multipart/mixed; boundary=b',
        ].join('\n'),
        [
          '--b',
          'Content-Type: multipart/alternative; boundary=c',
          '',
          '--c',
          'Content-Type: text/plain',
          '',
          'Plain hello',
          '--c',
          'Content-Type: text/html',
          '',
          '<p>Hello<script>x()</script></p>',
          '--c--',
          '--b',
          'Content-Type: application/pdf; name="plan.pdf"',
          'Content-Disposition: attachment; filename="plan.pdf"',
          'Content-Transfer-Encoding: base64',
          '',
          'JVBERi0=',
          '--b--',
        ].join('\n'),
      ),
    );
    expect(body).toEqual({
      to: 'Me <me@example.com>, You <you@example.com>',
      cc: '',
      text: 'Plain hello',
      html: '<p>Hello</p>',
      remoteImages: false,
      thread: {
        replyTo: undefined,
        to: [
          { name: 'Me', address: 'me@example.com' },
          { name: 'You', address: 'you@example.com' },
        ],
        cc: [],
        messageId: undefined,
        references: [],
      },
    });
  });

  it('keeps what a reply needs, and only well-formed message ids', async () => {
    const body = await parseBody(
      message(
        [
          'Reply-To: Desk <desk@example.com>',
          'Message-ID: <m2@example.com>',
          `References: <m0@example.com> <${'x'.repeat(300)}@example.com> <m1@example.com>`,
        ].join('\n'),
        'Hi',
      ),
    );
    expect(body.thread).toEqual({
      replyTo: { name: 'Desk', address: 'desk@example.com' },
      to: [],
      cc: [],
      messageId: '<m2@example.com>',
      references: ['<m0@example.com>', '<m1@example.com>'],
    });
  });

  it('keeps To and Cc for Reply all: group members, mail addresses only, capped', async () => {
    const many = Array.from({ length: 70 }, (_, at) => `p${at}@example.com`);
    const body = await parseBody(
      message(
        [
          'To: Team: Ann <ann@example.com>, bo@example.com;, not-an-address',
          `Cc: "Cy\\r\\nBcc: x" <cy@example.com>, ${many.join(', ')}`,
        ].join('\n'),
        'Hi',
      ),
    );
    expect(body.thread.to).toEqual([
      { name: 'Ann', address: 'ann@example.com' },
      { name: '', address: 'bo@example.com' },
    ]);
    expect(body.thread.cc).toHaveLength(50);
    expect(body.thread.cc[0]?.address).toBe('cy@example.com');
    expect(body.thread.cc[0]?.name).not.toMatch(/[\r\n]/);
    expect(body.cc).toContain('cy@example.com');
  });

  it('turns HTML-only mail into text too', async () => {
    const body = await parseBody(
      message('Content-Type: text/html', '<p>Only <b>HTML</b></p>'),
    );
    expect(body.text).toBe('Only HTML');
    expect(body.html).toBe('<p>Only <b>HTML</b></p>');
  });

  it('has no HTML for text-only mail', async () => {
    const body = await parseBody(message('Subject: x', 'Just text'));
    expect(body.html).toBeNull();
    expect(body.text).toBe('Just text');
  });
});
