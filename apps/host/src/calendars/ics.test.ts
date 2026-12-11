import { describe, expect, it } from 'vitest';
import {
  MAX_ATTENDEES,
  MAX_EVENTS,
  NotACalendar,
  parseCalendar,
} from './ics.ts';

/** An Outlook feed, as Outlook writes zones: a Windows name with its rules. */
const ROMANCE = `BEGIN:VTIMEZONE
TZID:Romance Standard Time
BEGIN:STANDARD
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE`;

const feed = (...parts: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...parts, 'END:VCALENDAR'].join('\r\n');

const DECEMBER = {
  from: new Date('2026-12-01T00:00:00Z'),
  to: new Date('2027-01-01T00:00:00Z'),
};

describe('parseCalendar', () => {
  it('lists attendees by name, or by address when they have none', async () => {
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:review',
        'SUMMARY:Review',
        'DTSTART:20261210T090000Z',
        'DTEND:20261210T100000Z',
        'ORGANIZER;CN=Ada:mailto:ada@example.com',
        'ATTENDEE;CN="Lovelace, Ada";ROLE=CHAIR:mailto:ada@example.com',
        'ATTENDEE;RSVP=TRUE:mailto:Bob@Example.com',
        'ATTENDEE;CN="Lovelace, Ada":mailto:ada@example.com',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events[0]?.attendees).toEqual(['Lovelace, Ada', 'Bob@Example.com']);
  });

  it('keeps the description, organiser and call link of a Google event', async () => {
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:sync',
        'SUMMARY:Sync',
        'DTSTART:20261210T090000Z',
        'DTEND:20261210T093000Z',
        'ORGANIZER;CN=Ada Lovelace:mailto:ada@example.com',
        'LOCATION:Room 4',
        'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
        'DESCRIPTION:Notes: <a href="https://example.com/doc">the doc</a><br>Bring slides\\, please.',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events[0]).toMatchObject({
      organizer: 'Ada Lovelace',
      callUrl: 'https://meet.google.com/abc-defg-hij',
      description:
        'Notes: the doc (https://example.com/doc)\nBring slides, please.',
    });
  });

  it("finds a Teams link in Outlook's HTML copy, and an organiser by address", async () => {
    const teams =
      'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0';
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:standup',
        'SUMMARY:Standup',
        'DTSTART:20261210T090000Z',
        'DTEND:20261210T091500Z',
        'ORGANIZER:mailto:bob@example.com',
        `X-ALT-DESC;FMTTYPE=text/html:<html><body><p>Daily</p><a href="${teams}">Join the meeting now</a></body></html>`,
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:lunch',
        'SUMMARY:Lunch',
        'DTSTART:20261210T120000Z',
        'DTEND:20261210T130000Z',
        'LOCATION:https://example.com/cafe',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events.map((e) => [e.organizer, e.callUrl, e.description])).toEqual([
      ['bob@example.com', teams, `Daily\nJoin the meeting now (${teams})`],
      ['', null, ''],
    ]);
  });

  it(`keeps at most ${MAX_ATTENDEES} attendees`, async () => {
    const many = Array.from(
      { length: MAX_ATTENDEES + 10 },
      (_, i) => `ATTENDEE:mailto:p${i}@example.com`,
    );
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:all-hands',
        'SUMMARY:All hands',
        'DTSTART:20261210T090000Z',
        'DTEND:20261210T100000Z',
        ...many,
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events[0]?.attendees).toHaveLength(MAX_ATTENDEES);
    expect(events[0]?.attendees[0]).toBe('p0@example.com');
  });

  it('expands a weekly meeting with a skipped and a moved occurrence', async () => {
    const { name, events } = await parseCalendar(
      feed(
        'X-WR-CALNAME:Work',
        ROMANCE,
        'BEGIN:VEVENT',
        'UID:standup',
        'SUMMARY:Standup',
        'LOCATION:Room 4',
        'DTSTART;TZID=Romance Standard Time:20261207T093000',
        'DTEND;TZID=Romance Standard Time:20261207T094500',
        'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6',
        'EXDATE;TZID=Romance Standard Time:20261209T093000',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:standup',
        'RECURRENCE-ID;TZID=Romance Standard Time:20261214T093000',
        'SUMMARY:Standup (moved)',
        'DTSTART;TZID=Romance Standard Time:20261214T110000',
        'DTEND;TZID=Romance Standard Time:20261214T111500',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(name).toBe('Work');
    expect(events.map((e) => [e.title, e.start, e.end])).toEqual([
      ['Standup', '2026-12-07T08:30:00.000Z', '2026-12-07T08:45:00.000Z'],
      [
        'Standup (moved)',
        '2026-12-14T10:00:00.000Z',
        '2026-12-14T10:15:00.000Z',
      ],
      ['Standup', '2026-12-16T08:30:00.000Z', '2026-12-16T08:45:00.000Z'],
      ['Standup', '2026-12-21T08:30:00.000Z', '2026-12-21T08:45:00.000Z'],
      ['Standup', '2026-12-23T08:30:00.000Z', '2026-12-23T08:45:00.000Z'],
    ]);
    expect(events[0]).toMatchObject({ location: 'Room 4', allDay: false });
    expect(new Set(events.map((e) => e.id)).size).toBe(5);
  });

  it('reads a zone the feed names but does not define', async () => {
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:ny',
        'SUMMARY:Call with New York',
        'DTSTART;TZID=America/New_York:20261210T090000',
        'DURATION:PT1H',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    // New York is UTC-5 in December.
    expect(events[0]).toMatchObject({
      start: '2026-12-10T14:00:00.000Z',
      end: '2026-12-10T15:00:00.000Z',
    });
  });

  it('keeps all-day events as days, ending the day after the last', async () => {
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:xmas',
        'SUMMARY:Holidays',
        'DTSTART;VALUE=DATE:20261224',
        'DTEND;VALUE=DATE:20261227',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:one-day',
        'SUMMARY:Day off',
        'DTSTART;VALUE=DATE:20261218',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events.map((e) => [e.title, e.allDay, e.start, e.end])).toEqual([
      ['Holidays', true, '2026-12-24', '2026-12-27'],
      ['Day off', true, '2026-12-18', '2026-12-19'],
    ]);
  });

  it('leaves out cancelled events and those outside the span', async () => {
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:gone',
        'STATUS:CANCELLED',
        'SUMMARY:Cancelled',
        'DTSTART:20261210T100000Z',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:old',
        'SUMMARY:Last year',
        'DTSTART:20251210T100000Z',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:kept',
        'SUMMARY:Kept',
        'DTSTART:20261210T100000Z',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events.map((e) => e.title)).toEqual(['Kept']);
  });

  it('keeps two events that share a UID apart', async () => {
    const event = (title: string) => [
      'BEGIN:VEVENT',
      'UID:same',
      `SUMMARY:${title}`,
      'DTSTART:20261210T100000Z',
      'END:VEVENT',
    ];
    const { events } = await parseCalendar(
      feed(...event('One'), ...event('Two')),
      DECEMBER,
    );
    expect(events.map((e) => e.id)).toEqual(['same', 'same#2']);
  });

  it('stops a rule that repeats every second since 1990', async () => {
    const started = Date.now();
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:flood',
        'SUMMARY:Flood',
        'DTSTART:19900101T000000Z',
        'RRULE:FREQ=SECONDLY',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events).toEqual([]);
    // eslint-disable-next-line no-restricted-syntax -- one parse takes most of a second, too long to repeat; the budget is ten times that
    expect(Date.now() - started).toBeLessThan(5000);
  }, 10_000);

  it(`keeps at most ${MAX_EVENTS} occurrences`, async () => {
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:busy',
        'SUMMARY:Busy',
        'DTSTART:20261201T000000Z',
        'RRULE:FREQ=MINUTELY',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events).toHaveLength(MAX_EVENTS);
  });

  it("keeps one series' moved occurrence out of another at the same time", async () => {
    const weekly = (uid: string, title: string) => [
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `SUMMARY:${title}`,
      'DTSTART:20261207T100000Z',
      'DTEND:20261207T110000Z',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'END:VEVENT',
    ];
    const { events } = await parseCalendar(
      feed(
        ...weekly('a', 'Planning'),
        ...weekly('b', 'One to one'),
        'BEGIN:VEVENT',
        'UID:a',
        'RECURRENCE-ID:20261214T100000Z',
        'SUMMARY:Planning (moved)',
        'DTSTART:20261214T150000Z',
        'DTEND:20261214T160000Z',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(
      events
        .filter((e) => e.start.startsWith('2026-12-14'))
        .map((e) => [e.title, e.start]),
    ).toEqual([
      ['Planning (moved)', '2026-12-14T15:00:00.000Z'],
      ['One to one', '2026-12-14T10:00:00.000Z'],
    ]);
  });

  it('keeps an occurrence moved into the span from after it', async () => {
    const { events } = await parseCalendar(
      feed(
        'BEGIN:VEVENT',
        'UID:monthly',
        'SUMMARY:Retro',
        'DTSTART:20261201T100000Z',
        'RRULE:FREQ=MONTHLY;COUNT=3',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:monthly',
        'RECURRENCE-ID:20270201T100000Z',
        'SUMMARY:Retro (early)',
        'DTSTART:20261228T100000Z',
        'END:VEVENT',
      ),
      DECEMBER,
    );
    expect(events.map((e) => [e.title, e.start])).toEqual([
      ['Retro', '2026-12-01T10:00:00.000Z'],
      ['Retro (early)', '2026-12-28T10:00:00.000Z'],
    ]);
  });

  it('reads a large feed, and many events with one UID, quickly', async () => {
    const plain = Array.from({ length: 20_000 }, (_, i) => [
      'BEGIN:VEVENT',
      `UID:${i % 2 === 0 ? 'same' : `event-${i}`}`,
      'SUMMARY:Busy',
      'DTSTART:20261210T100000Z',
      'END:VEVENT',
    ]).flat();
    const started = Date.now();
    const { events } = await parseCalendar(feed(...plain), DECEMBER);
    expect(events).toHaveLength(20_000);
    expect(new Set(events.map((e) => e.id)).size).toBe(20_000);
    // eslint-disable-next-line no-restricted-syntax -- one parse takes most of a second, too long to repeat; the budget is ten times that
    expect(Date.now() - started).toBeLessThan(5000);
  }, 10_000);

  it('refuses a page that is not a calendar', async () => {
    await expect(
      parseCalendar('<html>Sign in</html>', DECEMBER),
    ).rejects.toThrow(NotACalendar);
    await expect(
      parseCalendar('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n', DECEMBER),
    ).rejects.toThrow(NotACalendar);
  });
});
