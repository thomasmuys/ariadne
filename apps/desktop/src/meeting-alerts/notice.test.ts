import { describe, expect, it } from 'vitest';
import { meetingNotice } from './notice.ts';

const now = new Date('2026-12-11T13:55:00.000Z');
const time = (iso: string) =>
  new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

const review = {
  title: 'Design review',
  start: '2026-12-11T14:00:00.000Z',
  end: '2026-12-11T15:00:00.000Z',
  callUrl: 'https://zoom.us/j/123456789',
};

describe('meetingNotice', () => {
  it('says when it starts, its time and its call', () => {
    expect(meetingNotice(review, now)).toEqual({
      title: 'Design review',
      body: `Starts in 5 minutes · ${time(review.start)}–${time(review.end)} · Zoom call`,
    });
  });

  it('says so when it starts now or began a moment ago', () => {
    const at = (iso: string) =>
      meetingNotice(review, new Date(iso)).body.split(' · ')[0];
    expect(at('2026-12-11T13:59:10.000Z')).toBe('Starts in 1 minute');
    expect(at('2026-12-11T14:00:20.000Z')).toBe('Starts now');
    expect(at('2026-12-11T14:01:00.000Z')).toBe('Started 1 minute ago');
    expect(at('2026-12-11T14:06:00.000Z')).toBe('Started 6 minutes ago');
  });

  it('names an untitled meeting, keeps a title to one line and shortens it', () => {
    expect(meetingNotice({ ...review, title: ' ' }, now).title).toBe('Busy');
    expect(meetingNotice({ ...review, title: 'Plan\nQ1 ' }, now).title).toBe(
      'Plan Q1',
    );
    const long = meetingNotice({ ...review, title: 'x'.repeat(500) }, now);
    expect(long.title).toHaveLength(120);
    expect(long.title.endsWith('…')).toBe(true);
  });

  it('names no call when there is none', () => {
    expect(meetingNotice({ ...review, callUrl: null }, now).body).not.toMatch(
      /call/,
    );
  });
});
