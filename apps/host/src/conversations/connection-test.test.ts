import type { AssistantChoice, LocalServer } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { testConnection } from './connection-test.ts';
import type { Reply } from './reply.ts';

const local = (
  fields: Partial<LocalServer> = {},
  antigravity: string | undefined = undefined,
) => ({
  antigravity: () => Promise.resolve(antigravity),
  local: {
    server: () =>
      Promise.resolve({
        url: 'http://localhost:11434/v1',
        models: [],
        error: null,
        ...fields,
      }),
  },
});

/** Answers every test with `reply`, noting who was asked. */
function tester(reply: Partial<Reply>) {
  const asked: AssistantChoice[] = [];
  return {
    asked,
    test: (choice: AssistantChoice) => {
      asked.push(choice);
      return Promise.resolve({
        text: '',
        reads: [],
        error: undefined,
        ...reply,
      });
    },
  };
}

/** A clock that moves 5 ms each time it is read. */
const clock = () => {
  let ms = 0;
  return () => (ms += 5);
};

describe('testConnection', () => {
  it('asks Claude its smallest model and the others their default', async () => {
    const ready = tester({ text: 'Ready' });
    for (const id of ['claude', 'codex', 'gemini'] as const)
      await testConnection(ready, local(), id);
    expect(ready.asked).toEqual([
      { provider: 'claude', model: 'haiku' },
      { provider: 'codex' },
      { provider: 'gemini' },
    ]);
  });

  it('only opens a session with Antigravity CLI, asking nothing', async () => {
    const ready = tester({ text: 'Ready' });
    expect(
      await testConnection(ready, local(), 'antigravity', clock()),
    ).toEqual({ ok: true, asked: false, text: '', ms: 5 });
    expect(
      await testConnection(
        ready,
        local(
          {},
          'Antigravity CLI is not signed in: run `agy`, then reply to try again.',
        ),
        'antigravity',
        clock(),
      ),
    ).toEqual({
      ok: false,
      asked: false,
      text: 'Antigravity CLI is not signed in: run `agy`, then check again.',
      ms: 5,
    });
    expect(ready.asked).toEqual([]);
  });

  it('passes with what it answered, on one line, and how long it took', async () => {
    expect(
      await testConnection(
        tester({ text: '  Ready\n\n' }),
        local(),
        'codex',
        clock(),
      ),
    ).toEqual({ ok: true, asked: true, text: 'Ready', ms: 5 });
  });

  it('fails with the reason, or when it answered nothing', async () => {
    expect(
      await testConnection(
        tester({
          error:
            'Codex is not signed in: run `codex login`, then reply to try again.',
        }),
        local(),
        'codex',
        clock(),
      ),
    ).toEqual({
      ok: false,
      asked: true,
      text: 'Codex is not signed in: run `codex login`, then check again.',
      ms: 5,
    });
    expect(
      (await testConnection(tester({ text: ' ' }), local(), 'gemini')).text,
    ).toBe('It answered with nothing.');
  });

  it('asks the local server’s first model, or says why it cannot', async () => {
    const ready = tester({ text: 'Ready' });
    await testConnection(ready, local({ models: ['qwen3', 'llama'] }), 'local');
    expect(ready.asked).toEqual([{ provider: 'local', model: 'qwen3' }]);
    expect(
      (
        await testConnection(
          ready,
          local({ error: 'Nothing answered.' }),
          'local',
        )
      ).text,
    ).toBe('Nothing answered.');
    expect((await testConnection(ready, local(), 'local')).text).toBe(
      'The local model server has no models yet.',
    );
    expect(ready.asked).toHaveLength(1);
  });
});
