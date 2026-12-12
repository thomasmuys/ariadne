import { describe, expect, it } from 'vitest';
import {
  MAX_TASK_WORDS_TEXT,
  readDay,
  readTaskWords,
  type ReadTaskWordsOptions,
} from './read-task-words.ts';
import { typicalMs } from '../../../../../test-fixtures/timing.ts';

// Thursday 10 December 2026, 10:00 local time.
const now = new Date(2026, 11, 10, 10, 0);
const cave = { id: 'p-cave', name: 'Cave Game' };
const caveTools = { id: 'p-tools', name: 'Cave Game Tools' };
const home = { id: 'p-home', name: 'Home' };
const options: ReadTaskWordsOptions = {
  projects: [cave, caveTools, home],
  now,
};
const read = (text: string, more: Partial<ReadTaskWordsOptions> = {}) =>
  readTaskWords(text, { ...options, ...more });
const dueOf = (text: string) => read(`Task ${text}`).fields.dueDate;

describe('readTaskWords', () => {
  it('reads the example from the issue', () => {
    const words = read('Call Jonas tomorrow #Cave Game !high');
    expect(words.title).toBe('Call Jonas');
    expect(words.fields).toEqual({
      dueDate: '2026-12-11',
      projectId: 'p-cave',
      priority: 'high',
    });
    expect(words.read.map((w) => [w.kind, w.words])).toEqual([
      ['due', 'tomorrow'],
      ['project', '#Cave Game'],
      ['priority', '!high'],
    ]);
  });

  it('takes a date out of the middle of the title', () => {
    const words = read('Call Jonas about the contract tomorrow');
    expect(words.title).toBe('Call Jonas about the contract');
    expect(words.fields).toEqual({ dueDate: '2026-12-11' });
  });

  it('reads named days', () => {
    expect(dueOf('today')).toBe('2026-12-10');
    expect(dueOf('Tomorrow')).toBe('2026-12-11');
    expect(dueOf('tmrw')).toBe('2026-12-11');
    // A weekday is the next one after today: Thursday means next week's.
    expect(dueOf('fri')).toBe('2026-12-11');
    expect(dueOf('Monday')).toBe('2026-12-14');
    expect(dueOf('thursday')).toBe('2026-12-17');
  });

  it('reads next week, next month and next weekday', () => {
    expect(dueOf('next week')).toBe('2026-12-14');
    expect(dueOf('next month')).toBe('2027-01-01');
    expect(dueOf('next fri')).toBe('2026-12-18');
    expect(dueOf('next monday')).toBe('2026-12-14');
    expect(dueOf('next sat')).toBe('2026-12-19');
  });

  it('reads in some days or weeks', () => {
    expect(dueOf('in 3 days')).toBe('2026-12-13');
    expect(dueOf('in 1 day')).toBe('2026-12-11');
    expect(dueOf('in 2 weeks')).toBe('2026-12-24');
    expect(read('Put in a week of work').read).toEqual([]);
  });

  it('reads a day and a month, either way round, with or without a year', () => {
    expect(dueOf('14 dec')).toBe('2026-12-14');
    expect(dueOf('Dec 14')).toBe('2026-12-14');
    expect(dueOf('14th December')).toBe('2026-12-14');
    expect(dueOf('3 jan')).toBe('2027-01-03');
    expect(dueOf('1 Mar 2028')).toBe('2028-03-01');
    expect(dueOf('2027-02-05')).toBe('2027-02-05');
    // Today itself is still this year.
    expect(dueOf('10 dec')).toBe('2026-12-10');
    // A day this year has passed: next year's.
    expect(dueOf('9 dec')).toBe('2027-12-09');
  });

  it('leaves days that do not exist in the title', () => {
    expect(read('Task 31 feb').read).toEqual([]);
    expect(read('Task 2027-02-30').read).toEqual([]);
    expect(read('Task 45 dec').read).toEqual([]);
  });

  it('reads on, by and due with the date after them', () => {
    const words = read('Send the report by friday');
    expect(words.title).toBe('Send the report');
    expect(words.read[0]?.words).toBe('by friday');
    expect(read('Work on the deck').read).toEqual([]);
  });

  it('reads short weekdays that are also words only after on, by or due', () => {
    expect(read('Buy sun cream').read).toEqual([]);
    expect(read('Buy sun cream on sat').fields.dueDate).toBe('2026-12-12');
    expect(read('Buy sun cream on sat').title).toBe('Buy sun cream');
  });

  it('reads a time as a reminder on the due date', () => {
    const words = read('Call Jonas tomorrow at 14:00');
    expect(words.title).toBe('Call Jonas');
    expect(words.fields).toEqual({
      dueDate: '2026-12-11',
      remindAt: new Date(2026, 11, 11, 14, 0).toISOString(),
    });
  });

  it('reads a time without a date as today, or tomorrow once it has passed', () => {
    expect(read('Call 14:00').fields).toEqual({
      remindAt: new Date(2026, 11, 10, 14, 0).toISOString(),
    });
    expect(read('Call 9:30').fields).toEqual({
      remindAt: new Date(2026, 11, 11, 9, 30).toISOString(),
    });
  });

  it('leaves a time already gone on today’s due date in the title', () => {
    const words = read('Call Jonas today 9:00');
    expect(words.title).toBe('Call Jonas 9:00');
    expect(words.fields).toEqual({ dueDate: '2026-12-10' });
  });

  it('reads next week from a Sunday, and 29 Feb in its next leap year', () => {
    const sunday = new Date(2026, 11, 13, 10, 0);
    expect(read('Task next week', { now: sunday }).fields.dueDate).toBe(
      '2026-12-14',
    );
    expect(dueOf('29 feb')).toBe('2028-02-29');
  });

  it('reads a project name followed by a comma', () => {
    expect(read('Draw #Cave Game, then rest').fields.projectId).toBe('p-cave');
  });

  it('reads 12-hour times', () => {
    const at = (text: string) => read(`Call ${text} 14 dec`).fields.remindAt;
    expect(at('2pm')).toBe(new Date(2026, 11, 14, 14, 0).toISOString());
    expect(at('2:30pm')).toBe(new Date(2026, 11, 14, 14, 30).toISOString());
    expect(at('12am')).toBe(new Date(2026, 11, 14, 0, 0).toISOString());
    expect(at('12pm')).toBe(new Date(2026, 11, 14, 12, 0).toISOString());
    expect(read('Call 25:00').read).toEqual([]);
    expect(read('Call 13pm').read).toEqual([]);
    expect(read('Room 14').read).toEqual([]);
  });

  it('reads priorities', () => {
    expect(read('Fix it !urgent').fields).toEqual({ priority: 'urgent' });
    expect(read('Fix it !Med').fields).toEqual({ priority: 'medium' });
    expect(read('Fix it !low').fields).toEqual({ priority: 'low' });
    expect(read('Fix it !soon').read).toEqual([]);
  });

  it('picks the longest project name that fits, in any case', () => {
    expect(read('Draw #cave game tools now').fields.projectId).toBe('p-tools');
    expect(read('Draw #Cave Game now').fields.projectId).toBe('p-cave');
    expect(read('Draw #home').fields.projectId).toBe('p-home');
    expect(read('Draw #Cave').read).toEqual([]);
    expect(read('Draw #nowhere').title).toBe('Draw #nowhere');
    expect(read('Draw #').read).toEqual([]);
  });

  it('reads each kind once, from its first words', () => {
    const words = read('Move meeting from monday to friday !high !low');
    expect(words.fields).toEqual({ dueDate: '2026-12-14', priority: 'high' });
    expect(words.title).toBe('Move meeting from to friday !low');
  });

  it('keeps words the user took off in the title', () => {
    const words = read('Call Jonas tomorrow !high', {
      skip: new Set(['due']),
    });
    expect(words.title).toBe('Call Jonas tomorrow');
    expect(words.fields).toEqual({ priority: 'high' });
  });

  it('reads nothing when nothing would be left as a title', () => {
    expect(read('tomorrow')).toEqual({
      title: 'tomorrow',
      read: [],
      fields: {},
    });
    expect(read('  #Home  !high ')).toEqual({
      title: '#Home  !high',
      read: [],
      fields: {},
    });
  });

  it('reads a trailing comma or full stop with the word', () => {
    const words = read('Call Jonas tomorrow.');
    expect(words.title).toBe('Call Jonas');
    expect(words.read[0]?.words).toBe('tomorrow.');
  });

  it('leaves text over the limit unread, and reads long text quickly', () => {
    const long = `Call ${'a'.repeat(MAX_TASK_WORDS_TEXT)} tomorrow`;
    expect(read(long).read).toEqual([]);
    const many = `${'next in on by at # !'.repeat(48)} tomorrow`;
    const projects = Array.from({ length: 1_000 }, (_, n) => ({
      id: `p${n}`,
      name: `Project ${n} with a long name`,
    }));
    expect(
      typicalMs(() => {
        expect(read(many).fields.dueDate).toBe('2026-12-11');
        read(`${'#Project 1 with a '.repeat(50)}`, { projects });
      }),
    ).toBeLessThan(500);
  });
});

describe('readDay', () => {
  it('reads the words a due date takes, alone', () => {
    expect(readDay('fri', now)).toBe('2026-12-11');
    expect(readDay('  Friday ', now)).toBe('2026-12-11');
    expect(readDay('on Friday', now)).toBe('2026-12-11');
    expect(readDay('in 3 days', now)).toBe('2026-12-13');
    expect(readDay('14 dec', now)).toBe('2026-12-14');
    expect(readDay('Dec 14 2027', now)).toBe('2027-12-14');
    expect(readDay('next month', now)).toBe('2027-01-01');
    expect(readDay('next week', now)).toBe('2026-12-14');
    expect(readDay('today', now)).toBe('2026-12-10');
    expect(readDay('2027-01-05', now)).toBe('2027-01-05');
  });

  it('takes a short weekday that is also a word, since it stands alone', () => {
    expect(readDay('sat', now)).toBe('2026-12-12');
    expect(readDay('wed', now)).toBe('2026-12-16');
  });

  it('reads nothing from other text, more than a day, or too much', () => {
    expect(readDay('', now)).toBeUndefined();
    expect(readDay('soon', now)).toBeUndefined();
    expect(readDay('on', now)).toBeUndefined();
    expect(readDay('fri 14:00', now)).toBeUndefined();
    expect(readDay('2026-02-30', now)).toBeUndefined();
    expect(readDay(`fri${' '.repeat(200)}`, now)).toBeUndefined();
  });
});
