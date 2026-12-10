// @vitest-environment happy-dom
import type { ClaudeSignIn, LocalServer } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { useConnectionNames } from './connection-names.ts';
import type { Picker } from './picker/picker.ts';
import { createAiSettings, REMOVED_KEYS_TEXT } from './ai-settings.ts';

function setUp({
  local = { url: 'http://localhost:11434/v1', models: [], error: null },
  stored = {},
  signIn = 'signedIn',
  removed = false,
}: {
  local?: LocalServer;
  stored?: Record<string, string>;
  signIn?: ClaudeSignIn;
  removed?: boolean;
} = {}) {
  document.body.innerHTML = '<div id="ai"></div>';
  const calls: { method: string; params: unknown }[] = [];
  const store = new Map<string, string>(Object.entries(stored));
  const settings = createAiSettings({
    root: document.querySelector<HTMLElement>('#ai')!,
    api: {
      call: (async (method: string, params?: unknown) => {
        calls.push({ method, params });
        await Promise.resolve();
        if (method === 'runs.claudeSignIn') return { state: signIn };
        if (method === 'ai.removedKeys') return { removed };
        if (method === 'ai.localServer') return local;
        if (method === 'connections.rename') {
          const { id, name } = params as { id: string; name: string };
          if (name === 'Offline') throw new Error('Not connected');
          return name ? { [id]: name } : {};
        }
        if (method === 'ai.setLocalServer')
          return {
            url: (params as { url: string }).url,
            models: ['qwen3:8b'],
            error: null,
          };
        throw new Error(`unexpected ${method}`);
      }) as never,
    },
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    },
  });
  const q = <T extends Element>(s: string) => document.querySelector<T>(s)!;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const pick = (provider: string) => {
    const select = q<Picker>('#ai-provider');
    select.value = provider;
    select.dispatchEvent(new Event('change'));
  };
  return { settings, calls, store, q, flush, pick };
}

afterEach(() => useConnectionNames({}));

describe('AI settings', () => {
  it('never asks for an API key', async () => {
    const { settings } = setUp();
    await settings.refresh();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/API key/i);
  });

  it('lists each subscription and whether Claude Code is signed in', async () => {
    const { settings, q } = setUp({ signIn: 'apiKey' });
    await settings.refresh();
    const names = [...document.querySelectorAll('.ai-sub-name')].map(
      (n) => n.textContent,
    );
    expect(names).toEqual([
      'Claude Code',
      'Codex',
      'Gemini CLI',
      'Antigravity CLI',
      'Local model server',
    ]);
    expect(q('.ai-sub-state').textContent).toBe(
      'Set up with an API key, which Ariadne refuses',
    );
    expect(q<HTMLElement>('.ai-sub-state').dataset['state']).toBe('failed');
    expect(q('.ai-sub:nth-child(2) code').textContent).toBe('codex login');
  });

  it('says once that the old API keys were deleted', async () => {
    const { settings, q, flush } = setUp({ removed: true });
    await settings.refresh();
    await flush();
    expect(q<HTMLElement>('.ai-notice').hidden).toBe(false);
    expect(q('.ai-notice').textContent).toBe(REMOVED_KEYS_TEXT);
  });

  it('remembers the chosen model for Mail and projects', () => {
    const { store, q } = setUp();
    expect(q<Picker>('#ai-provider').value).toBe('claude');
    const model = q<Picker>('#ai-model');
    model.value = model.choices[1]!.value;
    model.dispatchEvent(new Event('change'));
    expect(JSON.parse(store.get('ariadne:ai-choice')!)).toEqual({
      provider: 'claude',
      model: model.choices[1]!.value,
    });
  });

  it("lists the local server's models", async () => {
    const { calls, q, flush, pick } = setUp({
      stored: {
        'ariadne:ai-choice': JSON.stringify({
          provider: 'local',
          model: 'qwen3:8b',
        }),
      },
    });
    // The remembered model stays while the list loads.
    expect(q<Picker>('#ai-model').value).toBe('qwen3:8b');
    pick('local');
    await flush();
    const form = q<HTMLInputElement>('#ai-server-input').form!;
    expect(form.hidden).toBe(false);
    q<HTMLInputElement>('#ai-server-input').value = 'http://127.0.0.1:1234/v1/';
    form.requestSubmit();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: 'ai.setLocalServer',
      params: { url: 'http://127.0.0.1:1234/v1' },
    });
    const models = q<Picker>('#ai-model');
    expect([...models.choices].map((o) => o.value)).toEqual(['qwen3:8b']);
  });

  it('forgets an old provider and starts with Claude', () => {
    const { q } = setUp({
      stored: {
        'ariadne:ai-choice': JSON.stringify({
          provider: 'openai',
          model: 'gpt-6.2-sol',
        }),
      },
    });
    expect(q<Picker>('#ai-provider').value).toBe('claude');
    expect(q<Picker>('#ai-model').value).toBe('claude-opus-5-5');
  });

  it('names a connection, as every picker shows it, and puts the default back', async () => {
    const { calls, q, flush } = setUp();
    const name = q<HTMLInputElement>('#connection-name-claude');
    expect(name.value).toBe('Claude Code');
    name.focus();
    name.value = '  Work Claude ';
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    // Leaving after Enter sends it only once.
    name.blur();
    await flush();
    const renames = () =>
      calls.filter((c) => c.method === 'connections.rename');
    expect(renames().map((c) => c.params)).toEqual([
      { id: 'claude', name: 'Work Claude' },
    ]);
    expect(name.value).toBe('Work Claude');
    expect(q<Picker>('#ai-provider').textContent).toBe('Work Claude');

    // Typing the tool's own name, or nothing, is the default again.
    name.focus();
    name.value = '';
    name.blur();
    await flush();
    expect(renames().at(-1)!.params).toEqual({ id: 'claude', name: '' });
    expect(name.value).toBe('Claude Code');
    expect(q<Picker>('#ai-provider').textContent).toBe('Claude Code');

    // A failed save keeps what was typed, to try again.
    name.focus();
    name.value = 'Offline';
    name.blur();
    await flush();
    expect(name.value).toBe('Offline');
    expect(q('#connection-name-claude-error').textContent).toBe(
      'Not saved; try again',
    );
  });
});
