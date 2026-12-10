// @vitest-environment happy-dom
import type { LocalServer, ProviderStatus } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { createAiSettings } from './ai-settings.ts';

const keyed: ProviderStatus[] = [
  { id: 'anthropic', hasKey: true, keyHint: 'abcd' },
  { id: 'openai', hasKey: false, keyHint: null },
  { id: 'google', hasKey: false, keyHint: null },
];

function setUp({
  local = { url: 'http://localhost:11434/v1', models: [], error: null },
  stored = {},
}: { local?: LocalServer; stored?: Record<string, string> } = {}) {
  document.body.innerHTML = '<div id="ai"></div>';
  const calls: { method: string; params: unknown }[] = [];
  const store = new Map<string, string>(Object.entries(stored));
  const errors: unknown[] = [];
  const settings = createAiSettings({
    root: document.querySelector<HTMLElement>('#ai')!,
    api: {
      call: (async (method: string, params?: unknown) => {
        calls.push({ method, params });
        await Promise.resolve();
        if (method === 'ai.providers') return keyed;
        if (method === 'ai.setKey') {
          const { provider, key } = params as {
            provider: string;
            key: string | null;
          };
          return {
            id: provider,
            hasKey: key !== null,
            keyHint: key?.slice(-4) ?? null,
          };
        }
        if (method === 'ai.localServer') return local;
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
    onError: (e) => errors.push(e),
  });
  const q = <T extends Element>(s: string) => document.querySelector<T>(s)!;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const pick = (provider: string) => {
    const select = q<HTMLSelectElement>('#ai-provider');
    select.value = provider;
    select.dispatchEvent(new Event('change'));
  };
  return { settings, calls, store, errors, q, flush, pick };
}

describe('AI settings', () => {
  it('asks for a key a provider lacks and stores it with the host', async () => {
    const { settings, calls, q, flush, pick } = setUp();
    await settings.refresh();
    expect(q<HTMLSelectElement>('#ai-provider').labels?.[0]?.textContent).toBe(
      'Provider',
    );
    expect(q<HTMLFormElement>('.ai-key').hidden).toBe(true);
    expect(q('.ai-key-button').textContent).toBe('Key ••••abcd');

    pick('openai');
    expect(q<HTMLFormElement>('.ai-key').hidden).toBe(false);
    q<HTMLInputElement>('#ai-key-input').value = '  sk-test-9999  ';
    q<HTMLFormElement>('.ai-key').requestSubmit();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: 'ai.setKey',
      params: { provider: 'openai', key: 'sk-test-9999' },
    });
    expect(q<HTMLFormElement>('.ai-key').hidden).toBe(true);
  });

  it('remembers the chosen provider and model for Mail and projects', () => {
    const { store, q, pick } = setUp();
    pick('openai');
    const model = q<HTMLSelectElement>('#ai-model');
    model.value = model.options[1]!.value;
    model.dispatchEvent(new Event('change'));
    expect(JSON.parse(store.get('ariadne:ai-choice')!)).toEqual({
      provider: 'openai',
      model: model.options[1]!.value,
    });
  });

  it("lists the local server's models and needs no key", async () => {
    const { calls, q, flush, pick } = setUp({
      stored: {
        'ariadne:ai-choice': JSON.stringify({
          provider: 'local',
          model: 'qwen3:8b',
        }),
      },
    });
    // The remembered model stays while the list loads.
    expect(q<HTMLSelectElement>('#ai-model').value).toBe('qwen3:8b');
    pick('local');
    await flush();
    const form = q<HTMLInputElement>('#ai-server-input').form!;
    expect(q<HTMLInputElement>('#ai-key-input').form!.hidden).toBe(true);
    expect(form.hidden).toBe(false);
    q<HTMLInputElement>('#ai-server-input').value = 'http://127.0.0.1:1234/v1/';
    form.requestSubmit();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: 'ai.setLocalServer',
      params: { url: 'http://127.0.0.1:1234/v1' },
    });
    const models = q<HTMLSelectElement>('#ai-model');
    expect([...models.options].map((o) => o.value)).toEqual(['qwen3:8b']);
  });
});
