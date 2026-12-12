// @vitest-environment happy-dom
import type { AssistantPrompt, HostEvent } from '@ariadne/contracts';
import { expect, it, vi } from 'vitest';
import type { AriadneBridge } from '../../ipc.ts';
import type { NoticeAction } from '../notice.ts';
import type { Picker } from '../picker/picker.ts';
import { promptLibrary } from './prompt-library.ts';
import { promptSettings } from './prompt-settings.ts';

const saved: AssistantPrompt = {
  id: crypto.randomUUID(),
  revision: crypto.randomUUID(),
  name: 'Explain',
  text: 'Explain this.',
  ai: { provider: 'gemini' },
};
function setup() {
  const load = Promise.withResolvers<AssistantPrompt[]>();
  const call = vi.fn(async (method: string) =>
    method === 'assistantPrompts.list' ? load.promise : null,
  );
  const listeners = new Set<(event: HostEvent) => void>();
  const api: Pick<AriadneBridge, 'call' | 'onHostEvent'> = {
    call: call as never,
    onHostEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const library = promptLibrary(api);
  let undo: NoticeAction | undefined;
  library.showNotice = (_, action) => {
    undo = action;
  };
  library.models = () => [{ text: 'Gemini CLI', value: 'gemini:' }];
  const root = document.createElement('div');
  root.id = 'ai-settings';
  document.body.replaceChildren(root);
  promptSettings(root, {
    api: api as AriadneBridge,
    connected: () => true,
    onError: (error) => {
      throw error;
    },
  });
  library.connect(true);
  return {
    root,
    load,
    call,
    library,
    undo: () => undo?.run(),
    emit(data: AssistantPrompt[]) {
      for (const listener of listeners)
        listener({ type: 'event', event: 'assistantPrompts.changed', data });
    },
  };
}

function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === label,
  );
  expect(button).toBeDefined();
  button!.click();
}

it('keeps new changes ahead of an old fetch and offers Undo at the original position', async () => {
  const { root, load, call, emit, undo, library } = setup();
  emit([saved]);
  load.resolve([]);
  await load.promise;
  await Promise.resolve();
  expect(root.textContent).toContain('Explain this.');
  click('Delete');
  expect(call).toHaveBeenLastCalledWith('assistantPrompts.change', {
    kind: 'delete',
    id: saved.id,
    revision: saved.revision,
  });
  emit([]);
  await vi.waitFor(() =>
    expect(root.textContent).toContain('No saved prompts'),
  );
  await Promise.resolve();
  undo();
  expect(call).toHaveBeenLastCalledWith('assistantPrompts.change', {
    kind: 'add',
    at: 0,
    name: 'Explain',
    text: 'Explain this.',
    ai: { provider: 'gemini' },
  });
  library.connect(false);
  expect(root.textContent).toContain('Offline');
  library.connect(true);
  await vi.waitFor(() =>
    expect(root.textContent).toContain('No saved prompts'),
  );
});

it('edits a prompt, keeps a draft through a host change and can save it as a new prompt', async () => {
  const { emit, call } = setup();
  emit([saved]);
  click('Edit');
  const name = document.querySelector<HTMLInputElement>(
    '.assistant-prompt-form input',
  )!;
  const text = document.querySelector<HTMLTextAreaElement>(
    '.assistant-prompt-form textarea',
  )!;
  const model = document.querySelector<Picker>(
    '.assistant-prompt-form .picker',
  )!;
  expect(model.value).toBe('gemini:');
  name.value = 'New name';
  text.value = 'Explain {cursor} briefly.';
  emit([]);
  expect(text.value).toBe('Explain {cursor} briefly.');
  call.mockRejectedValueOnce(new Error('Prompt removed'));
  click('Save');
  await vi.waitFor(() =>
    expect(document.querySelector('[role=alert]')?.textContent).toBe(
      'Prompt removed',
    ),
  );
  expect(call).toHaveBeenLastCalledWith('assistantPrompts.change', {
    ...saved,
    kind: 'edit',
    name: 'New name',
    text: text.value,
  });
  click('Save a copy');
  await vi.waitFor(() => expect(name.isConnected).toBe(false));
  expect(call).toHaveBeenLastCalledWith('assistantPrompts.change', {
    kind: 'add',
    name: 'New name',
    text: text.value,
    ai: { provider: 'gemini' },
  });
  expect(document.activeElement?.id).toBe('add-assistant-prompt');
});
