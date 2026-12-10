import { describe, expect, it } from 'vitest';
import type { MailPart } from './imap.ts';
import { base64Size, decodePart, listedParts } from './parts.ts';

const text: MailPart = { type: 'text/plain', size: 10 };
const html: MailPart = { type: 'text/html', size: 20 };
const pdf = (name: string): MailPart => ({
  type: 'application/pdf',
  encoding: 'base64',
  size: 100,
  disposition: 'attachment',
  dispositionParameters: { filename: name },
});

describe('listedParts', () => {
  it('lists the files of a message by section, leaving out its text and inline pictures', () => {
    const root: MailPart = {
      type: 'multipart/mixed',
      childNodes: [
        {
          type: 'multipart/related',
          childNodes: [
            { type: 'multipart/alternative', childNodes: [text, html] },
            { type: 'image/png', disposition: 'inline', size: 5 },
            // A picture without a disposition, as mailparser listed it.
            { type: 'image/gif', parameters: { name: 'dot.gif' }, size: 6 },
          ],
        },
        pdf('a.pdf'),
        { ...text, disposition: 'attachment' },
        { type: 'application/zip', disposition: 'x-unknown', size: 7 },
      ],
    };
    expect(listedParts(root)).toEqual([
      { name: 'dot.gif', section: '1.3', encoding: '', encodedSize: 6 },
      { name: 'a.pdf', section: '2', encoding: 'base64', encodedSize: 100 },
      { name: 'Attachment', section: '3', encoding: '', encodedSize: 10 },
      { name: 'Attachment', section: '4', encoding: '', encodedSize: 7 },
    ]);
  });

  it('numbers a message that is only a file as section 1', () => {
    expect(listedParts(pdf('only.pdf'))).toMatchObject([
      { name: 'only.pdf', section: '1' },
    ]);
    expect(listedParts(text)).toEqual([]);
  });

  it('lists the files of a forwarded message shown in place, and an attached one as one file', () => {
    const shown: MailPart = {
      type: 'message/rfc822',
      disposition: 'inline',
      childNodes: [
        { type: 'multipart/mixed', childNodes: [text, pdf('in.pdf')] },
      ],
    };
    const singlePart: MailPart = {
      type: 'message/rfc822',
      disposition: 'inline',
      childNodes: [pdf('alone.pdf')],
    };
    const attached: MailPart = {
      type: 'message/rfc822',
      disposition: 'attachment',
      dispositionParameters: { filename: 'fwd.eml' },
      childNodes: [pdf('hidden.pdf')],
    };
    const root: MailPart = {
      type: 'multipart/mixed',
      childNodes: [text, shown, singlePart, attached],
    };
    expect(
      listedParts(root).map(({ name, section }) => [name, section]),
    ).toEqual([
      ['in.pdf', '2.2'],
      ['alone.pdf', '3.1'],
      ['fwd.eml', '4'],
    ]);
  });

  it('cleans names and stops at the most the reader lists', () => {
    const many: MailPart = {
      type: 'multipart/mixed',
      childNodes: Array.from({ length: 150 }, () => pdf('a\r\nb‮.pdf')),
    };
    const listed = listedParts(many);
    expect(listed).toHaveLength(100);
    expect(listed[0]?.name).toBe('a b .pdf');
  });

  it('stays bounded on deep nesting', () => {
    let node: MailPart = pdf('deep.pdf');
    for (let depth = 0; depth < 5_000; depth += 1)
      node = { type: 'multipart/mixed', childNodes: [node] };
    expect(listedParts(node)).toEqual([]);
  });
});

/** A file in base64 as an encoder writes it: `width` characters a line. */
function encoded(bytes: number, width = 76, lineBreak = '\r\n') {
  const chars = Buffer.alloc(bytes, 7).toString('base64');
  const lines = chars.match(new RegExp(`.{1,${width}}`, 'g')) ?? [];
  return Buffer.from(lines.join(lineBreak));
}

describe('base64Size', () => {
  it('finds the exact size from the end of the part', () => {
    for (const bytes of [1, 2, 3, 56, 57, 58, 1_000, 99_999, 100_001]) {
      const body = encoded(bytes);
      expect(base64Size(body.length, body.subarray(-240))).toBe(bytes);
    }
  });

  it('reads other line lengths, bare line feeds and a trailing break', () => {
    const lf = encoded(10_000, 64, '\n');
    expect(base64Size(lf.length, lf.subarray(-240))).toBe(10_000);
    const trailing = Buffer.concat([encoded(10_001), Buffer.from('\r\n')]);
    expect(base64Size(trailing.length, trailing.subarray(-240))).toBe(10_001);
    const oneLine = encoded(10_002, 1_000_000);
    expect(base64Size(oneLine.length, oneLine.subarray(-240))).toBe(10_002);
  });

  it('falls back to an estimate when the lines are irregular', () => {
    const body = Buffer.concat([Buffer.from('AAAA\r\n'), encoded(9_999)]);
    const size = base64Size(body.length, body.subarray(-240));
    expect(Math.abs(size - 9_999)).toBeLessThan(10);
  });
});

describe('decodePart', () => {
  it('takes off base64 and quoted-printable, and leaves other parts as they are', () => {
    expect(decodePart('base64', Buffer.from('aGVs\r\nbG8='))).toEqual(
      Buffer.from('hello'),
    );
    expect(
      decodePart(
        'quoted-printable',
        Buffer.from('a=3Db=C3=A9 \t=\r\nc=\nd = x=4'),
      ),
    ).toEqual(Buffer.from('a=bé \tcd = x=4'));
    expect(decodePart('8bit', Buffer.from('=3D'))).toEqual(Buffer.from('=3D'));
  });
});
