// @vitest-environment happy-dom
import type { AiChoice } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { MainViews } from '../main-view.ts';
import { createChatSwitch } from './chat-switch.ts';

describe('the chat switch', () => {
  it("starts questions with the chosen project's Claude model", () => {
    let project = 'site';
    let choice: AiChoice | null = {
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
    };
    const views = {
      add: (_spec: unknown, mount: (root: HTMLElement) => unknown) => {
        const root = document.createElement('section');
        document.body.replaceChildren(root);
        return { view: mount(root), show: () => {}, hide: () => {} };
      },
    } as unknown as MainViews;
    const chat = createChatSwitch({
      views,
      api: {
        call: (() => new Promise(() => {})) as never,
        onHostEvent: () => () => {},
      },
      shortcuts: {
        starButton: () => ({
          element: document.createElement('button'),
          show: () => {},
        }),
        setCurrent: () => {},
        opened: () => {},
      },
      open: () => {},
      editors: () => [],
      currentPage: () => undefined,
      projectAi: () => ({ key: `${project}|${choice?.model}`, choice }),
      run: () => {},
      onError: (error) => {
        throw error;
      },
    });
    const model = document.querySelector<HTMLSelectElement>('#chat-model')!;
    expect(model.value).toBe('claude-sonnet-5-5');

    project = 'game';
    choice = { provider: 'google', model: 'gemini-4-neon' };
    chat.projectChanged();
    expect(model.value).toBe('');

    // A pick stays until the project or its model changes.
    model.value = 'claude-haiku-5-5';
    chat.projectChanged();
    expect(model.value).toBe('claude-haiku-5-5');
    project = 'site';
    choice = { provider: 'anthropic', model: 'claude-opus-5-5' };
    chat.projectChanged();
    expect(model.value).toBe('claude-opus-5-5');
  });
});
