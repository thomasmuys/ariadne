import type { ConnectionStatus } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { statusWords, testWords } from './connection-state.ts';

const status = (fields: Partial<ConnectionStatus>): ConnectionStatus => ({
  id: 'claude',
  found: '/usr/bin/claude',
  version: '2.1.0',
  signedIn: true,
  account: null,
  problem: null,
  fixes: [],
  ...fields,
});

describe('statusWords', () => {
  it('says a check is on its way', () => {
    expect(statusWords(undefined)).toEqual({
      state: 'checking',
      word: 'Checking…',
      facts: [],
    });
  });

  it('says ready with the version, account and place', () => {
    expect(
      statusWords(status({ account: 'ada@example.com · Max plan' })),
    ).toEqual({
      state: 'ready',
      word: 'Ready',
      facts: [
        'Version 2.1.0',
        'Signed in as ada@example.com · Max plan',
        'Installed at /usr/bin/claude',
      ],
    });
    expect(statusWords(status({ version: null })).facts).toEqual([
      'Signed in',
      'Installed at /usr/bin/claude',
    ]);
  });

  it('says a sign-in only a test can check', () => {
    expect(
      statusWords(status({ id: 'antigravity', signedIn: null })).facts,
    ).toContain('Test checks its sign-in.');
  });

  it('marks a problem, and a tool not installed as off', () => {
    expect(
      statusWords(status({ signedIn: false, problem: 'Not signed in.' })),
    ).toMatchObject({ state: 'attention', word: 'Needs attention' });
    expect(
      statusWords(status({ found: null, problem: 'Not installed.' })),
    ).toEqual({ state: 'off', word: 'Not installed', facts: [] });
  });

  it('says the local server is not running, or lacks models', () => {
    const local = (fields: Partial<ConnectionStatus>) =>
      statusWords(
        status({
          id: 'local',
          found: 'http://localhost:11434/v1',
          version: null,
          signedIn: null,
          ...fields,
        }),
      );
    expect(
      local({
        problem: 'Nothing answered.',
        fixes: [{ kind: 'install', url: 'https://ollama.com/download' }],
      }),
    ).toEqual({
      state: 'off',
      word: 'Not running',
      facts: ['Address http://localhost:11434/v1'],
    });
    expect(local({ problem: 'No models.' }).state).toBe('attention');
    expect(local({ account: '3 models' })).toEqual({
      state: 'ready',
      word: 'Ready',
      facts: ['Has 3 models', 'Address http://localhost:11434/v1'],
    });
  });
});

describe('testWords', () => {
  it('says what it answered and how fast, or why it failed', () => {
    expect(testWords({ ok: true, asked: false, text: '', ms: 900 })).toBe(
      'Works: it started and opened a session in 0.9 s.',
    );
    expect(testWords({ ok: true, asked: true, text: 'Ready', ms: 2345 })).toBe(
      'Works: it answered “Ready” in 2.3 s.',
    );
    expect(
      testWords({ ok: false, asked: true, text: 'Not signed in.', ms: 10 }),
    ).toBe('Test failed: Not signed in.');
  });
});
