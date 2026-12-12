import { describe, expect, it } from 'vitest';
import { unsubscribeOf, unsubscribeShown } from './unsubscribe-header.ts';

/** Header lines as mailparser keeps them: lower-case key, raw line. */
const lines = (...headers: string[]) =>
  headers.map((line) => ({
    key: line.slice(0, line.indexOf(':')).toLowerCase(),
    line,
  }));

describe('unsubscribeOf', () => {
  it('reads the https and mailto addresses and the one-click header', () => {
    const options = unsubscribeOf(
      lines(
        'List-Unsubscribe: <mailto:leave@news.example?subject=unsubscribe%20me>,\r\n <https://news.example/u?id=42>',
        'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
      ),
    );
    expect(options).toEqual({
      web: 'https://news.example/u?id=42',
      oneClick: true,
      mail: { to: 'leave@news.example', subject: 'unsubscribe me', body: '' },
    });
    expect(unsubscribeShown(options)).toEqual({
      via: 'one-click',
      target: 'https://news.example/u?id=42',
    });
  });

  it('prefers the mail to a web page without one click', () => {
    const options = unsubscribeOf(
      lines(
        'List-Unsubscribe: <https://news.example/page>, <mailto:off@news.example>',
      ),
    );
    expect(options?.oneClick).toBe(false);
    expect(unsubscribeShown(options)).toEqual({
      via: 'mail',
      target: 'off@news.example',
    });
  });

  it('offers a web page when it is the only way', () => {
    expect(
      unsubscribeShown(
        unsubscribeOf(lines('List-Unsubscribe: <https://news.example/page>')),
      ),
    ).toEqual({ via: 'web', target: 'https://news.example/page' });
  });

  it('keeps only https and mailto, never plain http or scripts', () => {
    expect(
      unsubscribeOf(
        lines(
          'List-Unsubscribe: <http://news.example/u>, <javascript:alert(1)>, <file:///etc/passwd>',
          'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
        ),
      ),
    ).toBeUndefined();
  });

  it('refuses a web address with credentials and a mailto that is no address', () => {
    expect(
      unsubscribeOf(
        lines(
          'List-Unsubscribe: <https://user:pw@news.example/u>, <mailto:not-an-address>',
        ),
      ),
    ).toBeUndefined();
  });

  it('needs the exact one-click value and an https address for one click', () => {
    const noWeb = unsubscribeOf(
      lines(
        'List-Unsubscribe: <mailto:off@news.example>',
        'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
      ),
    );
    expect(noWeb?.oneClick).toBe(false);
    const other = unsubscribeOf(
      lines(
        'List-Unsubscribe: <https://news.example/u>',
        'List-Unsubscribe-Post: List-Unsubscribe=Maybe',
      ),
    );
    expect(other?.oneClick).toBe(false);
  });

  it('says nothing for mail without the header', () => {
    expect(unsubscribeOf(lines('Subject: Hello'))).toBeUndefined();
    expect(unsubscribeShown(undefined)).toBeNull();
  });

  it('keeps a mailto subject on one line and caps it', () => {
    const subject = encodeURIComponent(
      `stop\r\nBcc: x@y.example${'a'.repeat(500)}`,
    );
    const options = unsubscribeOf(
      lines(`List-Unsubscribe: <mailto:off@news.example?subject=${subject}>`),
    );
    expect(options?.mail?.subject).not.toMatch(/[\r\n]/);
    expect(options?.mail?.subject.length).toBeLessThanOrEqual(200);
  });

  it('reads a huge or unclosed header quickly and without a match', () => {
    const huge = `List-Unsubscribe: ${'<'.repeat(200_000)}`;
    expect(unsubscribeOf(lines(huge))).toBeUndefined();
    const many = `List-Unsubscribe: ${'<x>,'.repeat(50_000)}<https://late.example/u>`;
    expect(unsubscribeOf(lines(many))).toBeUndefined();
  });
});
