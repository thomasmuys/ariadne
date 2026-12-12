import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import {
  claudeComplete,
  ClaudeCompletionError,
  type ClaudeAccess,
} from './claude-complete.ts';

const init = { type: 'system', subtype: 'init', apiKeySource: 'none' };
const say = (text: string, error?: string) => ({
  type: 'assistant',
  message: { content: [{ type: 'text', text }] },
  parent_tool_use_id: null,
  ...(error ? { error } : {}),
});
const done = { type: 'result', subtype: 'success', is_error: false };

/**
 * A Claude Code that plays `messages`; `'wait'` waits until it is stopped,
 * and `'throw'` fails as a crashed program would.
 */
function claude(
  messages: (object | 'wait' | 'throw')[],
  seen: { options?: Options; finished?: boolean } = {},
): ClaudeAccess {
  return {
    env: {},
    claudePath: () => Promise.resolve('claude'),
    query: ({ options }) => {
      seen.options = options;
      const signal = options.abortController!.signal;
      async function* run(): AsyncGenerator<SDKMessage> {
        try {
          for (const message of messages) {
            if (message === 'throw') throw new Error('exited with code 1');
            if (message === 'wait')
              await new Promise((_, reject) =>
                signal.addEventListener('abort', () =>
                  reject(new Error('aborted')),
                ),
              );
            else yield message as SDKMessage;
          }
        } finally {
          seen.finished = true;
        }
      }
      return run();
    },
  };
}

const ask = (access: ClaudeAccess, extra: object = {}) =>
  claudeComplete(access, {
    model: 'claude-haiku-5-5',
    instructions: 'Be brief.',
    prompt: 'Hi',
    maxChars: 100,
    ...extra,
  });

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => 'answered',
    (error: unknown) => {
      expect(error).toBeInstanceOf(ClaudeCompletionError);
      return (error as Error).message;
    },
  );

describe('claudeComplete', () => {
  it('joins the text and caps it', async () => {
    expect(await ask(claude([init, say('One'), say('Two'), done]))).toBe(
      'One\n\nTwo',
    );
    const long = claude([init, say('x'.repeat(150)), 'wait']);
    expect(await ask(long)).toHaveLength(100);
  });

  it('stops when asked, and leaves nothing running', async () => {
    const seen: { options?: Options; finished?: boolean } = {};
    const stop = new AbortController();
    const answer = failure(
      ask(claude([init, 'wait'], seen), { signal: stop.signal }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    stop.abort();
    expect(await answer).toBe('Stopped.');
    expect(seen.options!.abortController!.signal.aborted).toBe(true);
    expect(seen.finished).toBe(true);
  });

  it('gives up on a Claude Code that stalls', async () => {
    const seen: { finished?: boolean } = {};
    expect(
      await failure(ask(claude([init, 'wait'], seen), { timeoutMs: 20 })),
    ).toBe('Claude Code stopped responding. Try again.');
    expect(seen.finished).toBe(true);
  });

  it('says why Claude Code failed, without telling the user to reply', async () => {
    expect(
      await failure(ask(claude([init, say('', 'authentication_failed')]))),
    ).toBe(
      'Claude Code is not signed in. Sign in under Settings › Assistant and subscriptions, then try again.',
    );
    expect(
      await failure(
        ask(
          claude([
            init,
            { type: 'result', subtype: 'error', errors: ['Overloaded'] },
          ]),
        ),
      ),
    ).toBe('Overloaded');
    expect(
      await failure(
        ask(claude([init, { ...done, is_error: true, result: 'Usage limit' }])),
      ),
    ).toBe('Usage limit');
    expect(await failure(ask(claude([init, 'throw'])))).toBe(
      'Claude Code stopped: exited with code 1',
    );
  });
});
