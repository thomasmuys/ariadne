import { describe, expect, it } from 'vitest';
import { callServiceOf, findCallLink, linksIn } from './calendar-calls.ts';
import { typicalMs } from '../../../test-fixtures/timing.ts';

describe('callServiceOf', () => {
  it('knows Teams, Meet, Zoom and Webex meeting links', () => {
    expect(
      callServiceOf(
        'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d',
      ),
    ).toBe('Teams');
    expect(callServiceOf('https://teams.live.com/meet/9876543210')).toBe(
      'Teams',
    );
    expect(callServiceOf('https://meet.google.com/abc-defg-hij')).toBe('Meet');
    expect(callServiceOf('https://us02web.zoom.us/j/123456789?pwd=x')).toBe(
      'Zoom',
    );
    expect(callServiceOf('https://acme.webex.com/meet/ada')).toBe('Webex');
  });

  it('refuses other sites, look-alikes and plain http', () => {
    expect(
      callServiceOf('https://meet.google.com.evil.example/abc-defg-hij'),
    ).toBe(null);
    expect(callServiceOf('https://evilzoom.us/j/1')).toBe(null);
    expect(callServiceOf('http://meet.google.com/abc-defg-hij')).toBe(null);
    expect(callServiceOf('https://meet.google.com/')).toBe(null);
    expect(callServiceOf('https://zoom.us/pricing')).toBe(null);
    expect(callServiceOf('https://teams.microsoft.com/v2/?chat=19:abc')).toBe(
      null,
    );
    expect(
      callServiceOf('https://acme.webex.com/webappng/sites/acme/dashboard'),
    ).toBe(null);
    expect(callServiceOf('not a link')).toBe(null);
  });
});

describe('findCallLink', () => {
  it('takes the first call link, field by field, without the sentence around it', () => {
    expect(
      findCallLink([
        '',
        'Room 4 (https://example.com/map)',
        'Join: https://meet.google.com/abc-defg-hij. Or dial in.',
      ]),
    ).toBe('https://meet.google.com/abc-defg-hij');
    expect(
      findCallLink([
        'https://zoom.us/j/1',
        'https://meet.google.com/abc-defg-hij',
      ]),
    ).toBe('https://zoom.us/j/1');
  });

  it('reads a link out of HTML and finds none where there is none', () => {
    expect(
      findCallLink([
        '<a href="https://teams.microsoft.com/l/meetup-join/19%3a1">Join</a>',
      ]),
    ).toBe('https://teams.microsoft.com/l/meetup-join/19%3a1');
    expect(findCallLink(['Lunch at noon', ''])).toBe(null);
    expect(
      findCallLink([
        '<a href="https://us02web.zoom.us/j/123?uname=x&amp;pwd=abc">Join</a>',
      ]),
    ).toBe('https://us02web.zoom.us/j/123?uname=x&pwd=abc');
  });

  it('stays quick on a huge run of punctuation', () => {
    expect(
      typicalMs(() => {
        expect(linksIn(`https://x.y/${'.'.repeat(100_000)}`)).toEqual([
          'https://x.y/',
        ]);
      }),
    ).toBeLessThan(500);
  });
});
