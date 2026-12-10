import type { MailSummary } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { ReadMarks } from './read-marks.ts';

const row = (id: number, seen: boolean): MailSummary => ({
  id,
  from: { name: '', address: 'ann@example.com' },
  subject: `Subject ${id}`,
  date: '2026-12-10T09:00:00.000Z',
  seen,
  triage: null,
  summary: null,
  replied: false,
  messageId: null,
});

const seen = (list: MailSummary[]) => list.map((message) => message.seen);

describe('ReadMarks', () => {
  it('never drops a newer mark for a change that failed', () => {
    const marks = new ReadMarks();
    const unread = marks.set(1, false);
    marks.set(1, true, 4);
    marks.drop(1, unread);
    expect(seen(marks.apply([row(1, false)], 4))).toEqual([true]);
  });

  it('keeps a pending mark over every list until the host takes it', () => {
    const marks = new ReadMarks();
    marks.set(1, false);
    expect(seen(marks.apply([row(1, true)], 5))).toEqual([false]);
    expect(seen(marks.apply([row(1, true)], 9))).toEqual([false]);
  });

  it('keeps a mark over lists asked for before the host took it, then lets go', () => {
    const marks = new ReadMarks();
    marks.set(1, true, 3);
    expect(seen(marks.apply([row(1, false)], 3))).toEqual([true]);
    expect(seen(marks.apply([row(1, false)], 4))).toEqual([false]);
    // Gone for good: a later list from before the open can't bring it back.
    expect(seen(marks.apply([row(1, true)], 5))).toEqual([true]);
  });

  it('lets go once confirmed, and drops a mark that failed', () => {
    const marks = new ReadMarks();
    const first = marks.set(1, false);
    const second = marks.set(2, false);
    marks.confirm(first, 2);
    marks.drop(2, second);
    expect(seen(marks.apply([row(1, true), row(2, true)], 2))).toEqual([
      false,
      true,
    ]);
    expect(seen(marks.apply([row(1, true), row(2, true)], 3))).toEqual([
      true,
      true,
    ]);
  });
});
