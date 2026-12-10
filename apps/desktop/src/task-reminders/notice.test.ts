import { describe, expect, it } from 'vitest';
import { reminderNotice } from './notice.ts';

describe('reminderNotice', () => {
  it('names the task by its key and title', () => {
    expect(reminderNotice({ key: 'T-12', title: 'Call the printer' })).toEqual({
      title: 'Task reminder',
      body: 'T-12 Call the printer',
    });
  });

  it('keeps a title to one line and names an untitled task', () => {
    expect(reminderNotice({ key: 'T-3', title: ' Ship\nit ' }).body).toBe(
      'T-3 Ship it',
    );
    expect(reminderNotice({ key: 'T-4', title: '  ' }).body).toBe(
      'T-4 Untitled task',
    );
  });

  it('shortens a long title', () => {
    const { body } = reminderNotice({ key: 'T-5', title: 'x'.repeat(500) });
    expect(body).toHaveLength(200);
    expect(body.endsWith('…')).toBe(true);
  });
});
