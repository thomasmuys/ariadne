import { MAX_EVENT_DESCRIPTION } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { descriptionText, htmlToText } from './event-text.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

describe('descriptionText', () => {
  it('keeps plain text with its lines, and trims empty ones', () => {
    expect(descriptionText('Agenda:\r\n- Budget   \n\n\n\n- Hiring\n')).toBe(
      'Agenda:\n- Budget\n\n- Hiring',
    );
  });

  it('turns HTML into text, keeping lines, bullets and link addresses', () => {
    expect(
      descriptionText(
        '<p>Hi&nbsp;all,</p><ul><li>One &amp; two</li><li>Three</li></ul>' +
          '<a href="https://example.com/doc?a=1&amp;b=2">The doc</a><br>' +
          '<a href="https://example.com/x">https://example.com/x</a>' +
          '<script>alert(1)</script><style>p{}</style><br>' +
          '<a href="javascript:alert(1)">Bad</a>',
      ),
    ).toBe(
      'Hi all,\n\n• One & two\n• Three\nThe doc (https://example.com/doc?a=1&b=2)\nhttps://example.com/x\nBad',
    );
  });

  it("reads Outlook's HTML copy when the plain one is empty", () => {
    expect(
      descriptionText('  ', '<html><body><b>Bring</b> slides</body></html>'),
    ).toBe('Bring slides');
  });

  it('keeps a < that starts no tag', () => {
    expect(descriptionText('<p>Price < 5 and 3<4</p><p>tail')).toBe(
      'Price < 5 and 3<4\n\ntail',
    );
  });

  it('stops at an unclosed tag and caps what it keeps', () => {
    expect(htmlToText('<b>Kept</b> and <i then nothing')).toBe('Kept and ');
    expect(descriptionText('x'.repeat(MAX_EVENT_DESCRIPTION * 2))).toHaveLength(
      MAX_EVENT_DESCRIPTION,
    );
  });

  it('stays quick on hostile input', () => {
    expect(
      typicalMs(() => {
        descriptionText(`${' '.repeat(90_000)}x`);
        descriptionText('<b>'.concat('<'.repeat(90_000)));
        htmlToText('<a href="'.repeat(20_000));
        descriptionText(`<p>${'&amp;'.repeat(20_000)}</p>`);
      }),
    ).toBeLessThan(1000);
  });
});
