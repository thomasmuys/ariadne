import { describe, expect, it } from 'vitest';
import { openedEvent } from './opened-event.ts';

describe('openedEvent', () => {
  it('reads the meeting a notification names, a long id included', () => {
    const ref = {
      calendarId: '7d1f5c1e-9a42-4c55-9d38-3c7d0b6c2f11',
      id: `uid-${'x'.repeat(5000)}`,
      start: '2026-12-11T14:00:00.000Z',
    };
    expect(openedEvent(JSON.stringify(ref))).toEqual(ref);
  });

  it('refuses anything else', () => {
    expect(openedEvent('not json')).toBeUndefined();
    expect(openedEvent('{"calendarId":"a","id":"b"}')).toBeUndefined();
    expect(
      openedEvent('{"calendarId":"a","id":"b","start":"tomorrow"}'),
    ).toBeUndefined();
  });
});
