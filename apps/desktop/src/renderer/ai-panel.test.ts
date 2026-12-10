// @vitest-environment happy-dom
import type {
  AiChoice,
  HostEvent,
  LocalServer,
  Project,
  ProviderStatus,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { createAiPanel, MAX_CONTEXT_CHARS, systemPrompt } from './ai-panel.ts';
import { projectAi } from './project-ai.ts';

type Call = { method: string; params: unknown };

function setup(
  statuses: ProviderStatus[],
  beforeSend?: () => Promise<unknown>,
  projects?: { list: Project[]; selected: string | undefined },
  {
    local = { url: 'http://localhost:11434/v1', models: [], error: null },
    stored = {},
  }: { local?: LocalServer; stored?: Record<string, string> } = {},
) {
  document.body.innerHTML = '<aside id="ai" hidden></aside>';
  const calls: Call[] = [];
  let listener: (event: HostEvent) => void = () => {};
  const store = new Map<string, string>(Object.entries(stored));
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
      if (method === 'ai.localServer') return local;
      if (method === 'ai.setLocalServer')
        return {
          url: (params as { url: string }).url,
          models: ['qwen3:8b'],
          error: null,
        };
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
    ...(projects
      ? { projectAi: () => projectAi(projects.list, projects.selected) }
      : {}),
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

  it("lists the local server's models, needs no key and keeps its address", async () => {
    const down = 'No model server answers at http://localhost:11434/v1.';
    const { panel, calls, flush, q } = setup(keyed, undefined, undefined, {
      local: { url: 'http://localhost:11434/v1', models: [], error: down },
    });
    panel.show();
    await flush();
    const provider = q<HTMLSelectElement>('#ai-provider');
    provider.value = 'local';
    provider.dispatchEvent(new Event('change'));
    await flush();
    const send = q<HTMLButtonElement>('.ai-compose button[type=submit]');
    const form = q<HTMLFormElement>('#ai-server-input').form!;
    expect(q<HTMLFormElement>('#ai-key-input').form!.hidden).toBe(true);
    expect(form.hidden).toBe(false);
    expect(q('.ai-server-status').textContent).toBe(down);
    expect(send.disabled).toBe(true);

    q<HTMLInputElement>('#ai-server-input').value = 'http://127.0.0.1:1234/v1/';
    form.requestSubmit();
    await flush();
    expect(calls.at(-1)).toEqual({
      method: 'ai.setLocalServer',
      params: { url: 'http://127.0.0.1:1234/v1' },
    });
    expect(form.hidden).toBe(true);
    expect(q('.ai-compose .ai-key-button:not([hidden])').textContent).toBe(
      'Server 127.0.0.1:1234',
    );
    const models = q<HTMLSelectElement>('#ai-model');
    expect([...models.options].map((o) => o.value)).toEqual(['qwen3:8b']);
    expect(send.disabled).toBe(false);

    const input = q<HTMLTextAreaElement>('.ai-compose textarea');
    input.value = 'Hi';
    q<HTMLFormElement>('.ai-compose').requestSubmit();
    await flush();
    expect(calls.find((c) => c.method === 'ai.chat')?.params).toMatchObject({
      provider: 'local',
      model: 'qwen3:8b',
    });
  });

  it('keeps the remembered local model while the list loads, and a typed address', async () => {
    const { panel, calls, flush, q } = setup(keyed, undefined, undefined, {
      local: {
        url: 'http://localhost:11434/v1',
        models: ['llama3.2', 'qwen3:8b'],
        error: null,
      },
      stored: {
        'ariadne:ai-choice': JSON.stringify({
          provider: 'local',
          model: 'qwen3:8b',
        }),
      },
    });
    panel.show();
    await flush();
    expect(q<HTMLSelectElement>('#ai-model').value).toBe('qwen3:8b');
    expect(calls.filter((c) => c.method === 'ai.localServer')).toHaveLength(1);

    // An address typed but not saved survives a background check.
    q<HTMLButtonElement>('.ai-compose .ai-key-button:not([hidden])').click();
    const address = q<HTMLInputElement>('#ai-server-input');
    address.value = 'http://127.0.0.1:1234/v1';
    address.dispatchEvent(new Event('input'));
    address.blur();
    panel.hide();
    panel.show();
    await flush();
    expect(address.value).toBe('http://127.0.0.1:1234/v1');
    expect(address.form!.hidden).toBe(false);
    expect(q('.ai-server-status').textContent).toBe('Answers with 2 models.');
  });

  it('refuses an address that is not a server before asking the host', async () => {
    const { panel, calls, flush, q } = setup(keyed);
    panel.show();
    await flush();
    const provider = q<HTMLSelectElement>('#ai-provider');
    provider.value = 'local';
    provider.dispatchEvent(new Event('change'));
    await flush();
    q<HTMLInputElement>('#ai-server-input').value = 'localhost';
    q<HTMLFormElement>('#ai-server-input').form!.requestSubmit();
    await flush();
    expect(calls.some((c) => c.method === 'ai.setLocalServer')).toBe(false);
    expect(q('.ai-server-status').textContent).toMatch(/not a server address/);
    // The server answers but has nothing to run yet.
    expect(
      q<HTMLButtonElement>('.ai-compose button[type=submit]').disabled,
    ).toBe(true);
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

  it("starts with the chosen project's model and follows project switches", async () => {
    const projects = {
      list: [
        project(GAME, { provider: 'google', model: 'gemini-4-neon' }),
        project(SITE, { provider: 'anthropic', model: 'claude-sonnet-5-5' }),
        project(NOTES, null),
      ],
      selected: GAME as string | undefined,
    };
    const { panel, q, store } = setup(keyed, undefined, projects);
    store.set(
      'ariadne:ai-choice',
      JSON.stringify({ provider: 'anthropic', model: 'claude-haiku-5-5' }),
    );
    const provider = q<HTMLSelectElement>('#ai-provider');
    const model = q<HTMLSelectElement>('#ai-model');
    const shown = () => `${provider.value} ${model.value}`;
    expect(shown()).toBe('google gemini-4-neon');
    // Google has no key yet: the panel asks for one.
    expect(q<HTMLFormElement>('.ai-key').hidden).toBe(false);

    projects.selected = SITE;
    panel.projectChanged();
    expect(shown()).toBe('anthropic claude-sonnet-5-5');

    // A pick in a project with its own model lasts until the next switch,
    // and is not remembered as the last one used.
    model.value = 'claude-opus-5-5';
    model.dispatchEvent(new Event('change'));
    panel.projectChanged();
    expect(shown()).toBe('anthropic claude-opus-5-5');
    expect(JSON.parse(store.get('ariadne:ai-choice')!)).toEqual({
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
    });

    // A project without a model, and all projects, use the last one used.
    projects.selected = NOTES;
    panel.projectChanged();
    expect(shown()).toBe('anthropic claude-haiku-5-5');
    projects.selected = undefined;
    panel.projectChanged();
    expect(shown()).toBe('anthropic claude-haiku-5-5');

    // Setting the project's model in Projects applies it at once.
    projects.list = projects.list.map((p) =>
      p.id === NOTES
        ? project(NOTES, { provider: 'openai', model: 'my-own' })
        : p,
    );
    projects.selected = NOTES;
    panel.projectChanged();
    expect(shown()).toBe('openai my-own');
    expect([...model.options].map((o) => o.textContent)).toContain('my-own');
  });

  it('waits to follow the project while a key is being typed', async () => {
    const projects = {
      list: [project(GAME, { provider: 'google', model: 'gemini-4-neon' })],
      selected: undefined as string | undefined,
    };
    const noKeys = keyed.map((status) => ({ ...status, hasKey: false }));
    const { panel, q, flush } = setup(noKeys, undefined, projects);
    panel.show();
    await flush();
    const key = q<HTMLInputElement>('#ai-key-input');
    key.focus();
    key.value = 'sk-ant-typed';
    projects.selected = GAME;
    panel.projectChanged();
    // Still Anthropic's key form, as the user saw it when typing.
    expect(q<HTMLSelectElement>('#ai-provider').value).toBe('anthropic');
    expect(q('.ai-key label').textContent).toBe('Anthropic API key');
    // Cleared and left: the project's model comes in.
    key.value = '';
    key.blur();
    await flush();
    expect(q<HTMLSelectElement>('#ai-provider').value).toBe('google');
  });

  it('keeps the model of a reply on its way until it ends', async () => {
    const projects = {
      list: [
        project(SITE, { provider: 'anthropic', model: 'claude-sonnet-5-5' }),
      ],
      selected: undefined as string | undefined,
    };
    const { panel, calls, emit, flush, q } = setup(keyed, undefined, projects);
    panel.show();
    await flush();
    const input = q<HTMLTextAreaElement>('.ai-compose textarea');
    input.value = 'Hi';
    q('.ai-compose').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const { chatId } = calls.find((c) => c.method === 'ai.chat')!.params as {
      chatId: string;
    };
    projects.selected = SITE;
    panel.projectChanged();
    const model = q<HTMLSelectElement>('#ai-model');
    expect(model.value).toBe('claude-opus-5-5');
    emit('ai.delta', { chatId, text: 'Hello' });
    emit('ai.finished', { chatId });
    expect(model.value).toBe('claude-sonnet-5-5');
  });
});

const GAME = '00000000-0000-4000-a000-000000000001';
const SITE = '00000000-0000-4000-a000-000000000002';
const NOTES = '00000000-0000-4000-a000-000000000003';

function project(id: string, ai: AiChoice | null): Project {
  return {
    id,
    name: id,
    icon: '',
    position: 0,
    folders: [],
    ai,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
}
