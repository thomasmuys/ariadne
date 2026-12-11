import { describe, expect, it } from 'vitest';
import { exitProblem, parseEvent, withBranchAsk } from './codex-cloud.ts';

describe('Codex cloud output', () => {
  it('reads the thread, the turn start and errors, and nothing else', () => {
    const id = '019b2c4e-7f1a-7c3d-9e8f-0a1b2c3d4e5f';
    expect(
      parseEvent(JSON.stringify({ type: 'thread.started', thread_id: id })),
    ).toEqual({
      type: 'thread.started',
      thread: id,
    });
    // A thread id that is no UUID is not kept.
    expect(
      parseEvent(JSON.stringify({ type: 'thread.started', thread_id: '../x' })),
    ).toEqual({ type: 'thread.started', thread: undefined });
    expect(parseEvent('{"type":"turn.started"}')).toEqual({
      type: 'turn.started',
    });
    expect(
      parseEvent(
        JSON.stringify({
          type: 'turn.failed',
          error: { message: 'No environment' },
        }),
      ),
    ).toEqual({ type: 'error', message: 'Codex Cloud: No environment' });
    expect(parseEvent('{"type":"error"}')).toEqual({
      type: 'error',
      message: 'Codex Cloud reported an error.',
    });
    expect(parseEvent('{"type":"item.completed"}')).toBeUndefined();
    expect(parseEvent('not json')).toBeUndefined();
    expect(parseEvent('null')).toBeUndefined();
  });

  it('says why Codex stopped, from its Error line', () => {
    expect(
      exitProblem(
        'Reading additional input from stdin...\nError: Sign in with ChatGPT and reopen Codex to use Cloud.\n\nStack backtrace:\n',
      ),
    ).toMatch(/needs your ChatGPT sign-in/);
    expect(exitProblem('Error: no cloud project for this folder\n')).toBe(
      'Codex did not start the cloud thread: no cloud project for this folder',
    );
    expect(exitProblem('')).toMatch(/stopped before it started/);
  });

  it('asks for the work on the run’s branch after the user’s words', () => {
    expect(withBranchAsk('Jump', 'codex/ariadne-abc')).toMatch(
      /^Jump\n\n---\n.*push them to the branch `codex\/ariadne-abc` on `origin`/,
    );
  });
});
