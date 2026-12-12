import { describe, expect, it } from 'vitest';
import {
  branchNote,
  plainText,
  sentAnswer,
  sessionIn,
  startProblem,
} from './cloud-output.ts';
import { typicalMs } from '../../../../../test-fixtures/timing.ts';

describe('what Claude Code prints for a cloud session', () => {
  it('finds the session link among the terminal’s control codes', () => {
    const screen =
      '\x1b[?25l\x1b]0;claude\x07\x1b[2mView:\x1b[22m\x1b[9Ghttps://claude.ai/code/session_01HJKLMNOP?from=cli&m=0\r\n';
    expect(sessionIn(plainText(screen))).toEqual({
      id: 'session_01HJKLMNOP',
      url: 'https://claude.ai/code/session_01HJKLMNOP',
    });
    expect(sessionIn('https://claude.ai/code/settings')).toBeUndefined();
    expect(sessionIn('https://evil.example/code/session_01X')).toBeUndefined();
  });

  it('says what stopped a start, in words to act on', () => {
    expect(
      startProblem(
        plainText('Yes,\x1b[6GI\x1b[8Gtrust\x1b[14Gthis\x1b[19Gfolder'),
      ),
    ).toMatch(/trust it/);
    expect(
      startProblem('Error: Cloud sessions are disabled by your organization'),
    ).toBe(
      'Claude Code could not start the cloud session: Cloud sessions are disabled by your organization',
    );
    expect(startProblem('Welcome to Claude Code')).toBeUndefined();
  });

  it('keeps the note about a branch GitHub does not have', () => {
    expect(
      branchNote(
        'Branch  sound is not on GitHub; starting from main instead.\r\nmore',
      ),
    ).toBe('Branch sound is not on GitHub; starting from main instead.');
  });

  it('reads the answer to a message sent to a session', () => {
    expect(
      sentAnswer(
        '{"ok":true,"session_id":"session_01A","url":"https://claude.ai/code/session_01A?from=cli"}\n',
      ),
    ).toEqual({
      sent: { id: 'session_01A', url: 'https://claude.ai/code/session_01A' },
    });
    expect(
      sentAnswer('{"ok":false,"session_id":"session_01A","error":"archived"}'),
    ).toEqual({
      error: 'The cloud session did not take the message: archived.',
    });
    expect(sentAnswer('')).toEqual({
      error:
        'Claude Code did not say whether the cloud session got the message: it printed nothing',
    });
  });

  it('reads a long run of escape codes in linear time', () => {
    const noise = '\x1b['.repeat(200_000);
    expect(
      typicalMs(() => {
        plainText(noise);
      }),
    ).toBeLessThan(500);
  });
});
