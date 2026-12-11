import { describe, expect, it } from 'vitest';
import { sentLaterNotice } from './sent-later.ts';

const sent = {
  subject: 'Plans\nfor Friday',
  to: 'ann@example.com',
  sendAt: '2026-12-11T08:00:00.000Z',
  late: false,
};

describe('sentLaterNotice', () => {
  it('stays quiet for mail that went on time', () => {
    expect(sentLaterNotice(sent)).toBeUndefined();
  });

  it('says mail went late because Ariadne was closed', () => {
    const notice = sentLaterNotice(
      { ...sent, late: true },
      new Date('2026-12-11T12:00:00Z'),
    );
    expect(notice?.title).toBe('Scheduled mail sent late');
    expect(notice?.body).toMatch(
      /^“Plans for Friday” to ann@example\.com was due at .+, while Ariadne was closed\. It went out now\.$/,
    );
  });

  it('says why mail failed and whether Ariadne tries again', () => {
    const failed = { ...sent, error: 'The server is down.' };
    expect(sentLaterNotice({ ...failed, retrying: true })).toEqual({
      title: 'Scheduled mail not sent',
      body: '“Plans for Friday” to ann@example.com could not go out: The server is down. Ariadne tries again in a few minutes.',
    });
    expect(sentLaterNotice({ ...failed, retrying: false })?.body).toContain(
      'Open Scheduled in Mail to send it.',
    );
  });

  it('shortens a long subject', () => {
    const notice = sentLaterNotice({
      ...sent,
      late: true,
      subject: 'x'.repeat(300),
    });
    expect(notice?.body).toContain(`“${'x'.repeat(79)}…”`);
  });
});
