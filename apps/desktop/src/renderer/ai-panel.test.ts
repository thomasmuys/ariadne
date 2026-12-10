// @vitest-environment happy-dom
import type { HostEvent, ProviderStatus } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { createAiPanel, MAX_CONTEXT_CHARS, systemPrompt } from './ai-panel.ts';

type Call = { method: string; params: unknown };

function setup(
  statuses: ProviderStatus[],
  beforeSend?: () => Promise<unknown>,
) {
  document.body.innerHTML = '<aside id="ai" hidden></aside>';
  const calls: Call[] = [];
  let listener: (event: HostEvent) => void = () => {};
  const store = new Map<string, string>();
  let next = 0;
  const errors: unknown[] = [];
  const api = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      if (method === 'ai.providers') return statuses;
      if (method === 'ai.setKey') {
        const { provider, key } = params as { provider: string; key: string };
        return {
          id: provider,
          hasKey: key !== null,
          keyHint: key?.slice(-4) ?? null,
        };
      }
      if (method === 'ai.chat')
        return { chatId: (params as { chatId: string }).chatId };
      if (method === 'ai.cancel') return { cancelled: true };
      throw new Error(`unexpected ${method}`);
    },
    onHostEvent: (l: (event: HostEvent) => void) => {
      listener = l;
      return () => {};
    },
  };
  const panel = createAiPanel({
    root: document.querySelector<HTMLElement>('#ai')!,
    api: api as never,
    context: () => ({
      id: '33333333-3333-4333-8333-333333333333',
      title: 'Plan',
      text: 'Ship it.',
      selection: 'it',
    }),
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    },
    newId: () => `00000000-0000-4000-8000-00000000000${next++}`,
    onError: (e) => errors.push(e),
    ...(beforeSend ? { beforeSend } : {}),
  });
  const q = <T extends Element>(s: string) => document.querySelector<T>(s)!;
  const emit = (event: HostEvent['event'], data: Record<string, unknown>) =>
    listener({ type: 'event', event, data } as HostEvent);
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { panel, calls, emit, flush, q, store, errors };
}

const keyed: ProviderStatus[] = [
  { id: 'anthropic', hasKey: true, keyHint: 'abcd' },
  { id: 'openai', hasKey: false, keyHint: null },
  { id: 'google', hasKey: false, keyHint: null },
];

describe('systemPrompt', () => {
  it('includes the open page, cut when long', () => {
    expect(systemPrompt(undefined)).not.toContain('<page>');
    const long = systemPrompt({
      id: 'x',
      title: 'T',
      text: 'x'.repeat(MAX_CONTEXT_CHARS + 10),
    });
    expect(long).toContain('"T"');
    expect(long).toContain('[…page continues]');
  });
});

describe('AI panel', () => {
  it('streams a reply about the open page and keeps the conversation', async () => {
    const { panel, calls, emit, flush, q } = setup(keyed);
    panel.show();
    await flush();
    const input = q<HTMLTextAreaElement>('.ai-compose textarea');
    input.value = 'Summarise';
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await flush();
    const chat = calls.find((c) => c.method === 'ai.chat')!.params as {
      chatId: string;
      provider: string;
      model: string;
      system: string;
      messages: unknown[];
    };
    expect(chat.provider).toBe('anthropic');
    expect(chat.model).toBe('claude-opus-5-5');
    expect(chat.system).toContain('Ship it.');
    expect(chat.system).toContain('<selection>\nit\n</selection>');
    expect(chat).toHaveProperty(
      'pageId',
      '33333333-3333-4333-8333-333333333333',
    );
    expect(chat.messages).toEqual([{ role: 'user', content: 'Summarise' }]);
    expect(q('.ai-compose button[type=submit]').textContent).toBe('Stop');

    emit('ai.delta', { chatId: chat.chatId, text: '<b>Ship' });
    emit('ai.delta', { chatId: 'someone-else', text: 'nope' });
    emit('ai.delta', { chatId: chat.chatId, text: '</b> it' });
    // Plain text: markup is shown, never parsed.
    expect(q('.ai-assistant').textContent).toBe('<b>Ship</b> it');
    expect(q('.ai-assistant').children).toHaveLength(0);
    emit('ai.note', { chatId: chat.chatId, text: 'Rewrote “it”' });
    expect(q('.ai-note').textContent).toBe('Rewrote “it”');
    emit('ai.finished', { chatId: chat.chatId });
    expect(panel.history).toEqual([
      { role: 'user', content: 'Summarise' },
      { role: 'assistant', content: '<b>Ship</b> it' },
    ]);
    expect(q('.ai-compose button[type=submit]').textContent).toBe('Send');
  });

  it('asks for a key first and stores it with the host', async () => {
    const { panel, calls, flush, q } = setup(keyed);
    panel.show();
    await flush();
    const provider = q<HTMLSelectElement>('#ai-provider');
    expect(provider.labels?.[0]?.textContent).toBe('Provider');
    expect(q<HTMLSelectElement>('#ai-model').labels?.[0]?.textContent).toBe(
      'Model',
    );
    provider.value = 'openai';
    provider.dispatchEvent(new Event('change'));
    expect(q<HTMLFormElement>('.ai-key').hidden).toBe(false);
    expect(
      q<HTMLButtonElement>('.ai-compose button[type=submit]').disabled,
    ).toBe(true);
    q<HTMLInputElement>('#ai-key-input').value = '  sk-test-9999  ';
    q('.ai-key').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(calls.at(-1)).toEqual({
      method: 'ai.setKey',
      params: { provider: 'openai', key: 'sk-test-9999' },
    });
    expect(q<HTMLFormElement>('.ai-key').hidden).toBe(true);
    expect(
      q<HTMLButtonElement>('.ai-compose button[type=submit]').disabled,
    ).toBe(false);
  });

  it('remembers the chosen model', async () => {
    const { store, q } = setup(keyed);
    const model = q<HTMLSelectElement>('#ai-model');
    model.value = 'claude-haiku-5-5';
    model.dispatchEvent(new Event('change'));
    expect(JSON.parse(store.get('ariadne:ai-choice')!)).toEqual({
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
    });
  });

  it('starts a new chat without the reply that was still coming', async () => {
    const { panel, calls, emit, flush, q } = setup(keyed);
    panel.show();
    await flush();
    const input = q<HTMLTextAreaElement>('.ai-compose textarea');
    input.value = 'Old question';
    q('.ai-compose').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const { chatId } = calls.find((c) => c.method === 'ai.chat')!.params as {
      chatId: string;
    };
    emit('ai.delta', { chatId, text: 'Old answer' });
    [...document.querySelectorAll('.ai-compose button')]
      .find((b) => b.textContent === 'New chat')!
      .dispatchEvent(new Event('click'));
    await flush();
    expect(calls.at(-1)).toEqual({ method: 'ai.cancel', params: { chatId } });
    emit('ai.delta', { chatId, text: ' more' });
    emit('ai.finished', { chatId, cancelled: true });
    expect(panel.history).toEqual([]);
    expect(document.querySelectorAll('.ai-messages li')).toHaveLength(0);
    expect(q('.ai-compose button[type=submit]').textContent).toBe('Send');
  });

  it('never asks when stopped while edits are still saving', async () => {
    document.body.innerHTML = '';
    let release: () => void = () => {};
    const saving = new Promise<void>((resolve) => (release = resolve));
    const { panel, calls, flush, q } = setup(keyed, () => saving);
    panel.show();
    await flush();
    q<HTMLTextAreaElement>('.ai-compose textarea').value = 'Hi';
    q('.ai-compose').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    q('.ai-compose').dispatchEvent(new Event('submit', { cancelable: true }));
    release();
    await flush();
    expect(calls.map((c) => c.method)).not.toContain('ai.chat');
    expect(calls.map((c) => c.method)).not.toContain('ai.cancel');
    expect(q('.ai-compose button[type=submit]').textContent).toBe('Send');
  });

  it('stops a reply and shows errors without adding them to the chat', async () => {
    const { panel, calls, emit, flush, q } = setup(keyed);
    panel.show();
    await flush();
    const input = q<HTMLTextAreaElement>('.ai-compose textarea');
    input.value = 'Hi';
    q('.ai-compose').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const { chatId } = calls.find((c) => c.method === 'ai.chat')!.params as {
      chatId: string;
    };
    q('.ai-compose').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(calls.at(-1)).toEqual({ method: 'ai.cancel', params: { chatId } });
    emit('ai.finished', { chatId, error: 'Anthropic refused the key.' });
    expect(q('.ai-error').textContent).toBe('Anthropic refused the key.');
    expect(panel.history).toEqual([]);
    expect(input.value).toBe('Hi');
  });
});
