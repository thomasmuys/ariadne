// @vitest-environment happy-dom
import type { AiChoice } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetConnectionChecks } from '../connection-checks.ts';
import type { Picker } from '../picker/picker.ts';
import type { MainViews } from '../main-view.ts';
import type { OpenPage } from './assistant-panel.ts';
import { testProject } from '../project-settings/fake-projects-host.ts';
import { createChatSwitch } from './chat-switch.ts';

function setUp() {
  const state: {
    project: string;
    choice: AiChoice | null;
    page: OpenPage | undefined;
    rowClick?: (() => void) | undefined;
  } = {
    project: 'site',
    choice: { provider: 'claude', model: 'claude-sonnet-5-5' },
    page: undefined,
  };
  const call = vi.fn<(method: string, params?: unknown) => Promise<never>>(
    () => new Promise(() => {}),
  );
  const panelRoot = document.createElement('aside');
  panelRoot.id = 'ai-panel';
  panelRoot.hidden = true;
  const viewRoot = document.createElement('section');
  document.body.replaceChildren(viewRoot, panelRoot);
  let viewShown = false;
  const showView = vi.fn(() => (viewShown = true));
  const views = {
    add: (
      _spec: unknown,
      mount: (root: HTMLElement) => { visible: boolean },
      hooks: { rowClick?: () => void },
    ) => {
      state.rowClick = hooks.rowClick;
      const view = mount(viewRoot);
      return {
        view: {
          ...view,
          get visible() {
            return viewShown;
          },
        },
        show: showView,
        hide: () => (viewShown = false),
      };
    },
    commands: { add: () => {} },
  } as unknown as MainViews;
  const chat = createChatSwitch({
    views,
    api: {
      call: call,
      copyText: () => Promise.resolve(),
      onHostEvent: () => () => {},
      openFile: () => Promise.resolve(),
      openProjectFile: () => Promise.resolve(),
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
    panelRoot,
    pageInFront: () => state.page,
    beforeSend: () => Promise.resolve(),
    connected: () => true,
    openSettings: () => {},
    shell: {
      current: undefined,
      pages: [],
      showNotice: () => {},
      openVersion: () => {},
      get selectedProject() {
        return state.project;
      },
    },
    projects: () => [
      testProject(state.project, { id: state.project, ai: state.choice }),
    ],
    run: () => {},
    onError: (error) => {
      throw error;
    },
  });
  return { state, chat, panelRoot, viewRoot, showView, call };
}

afterEach(() => resetConnectionChecks());

describe('the assistant switch', () => {
  it("starts new conversations with the chosen project's model, in the view and the panel", () => {
    const { state, chat } = setUp();
    const models = () => [...document.querySelectorAll<Picker>('.chat-model')];
    expect(models()).toHaveLength(2);
    const [model] = models();
    // Claude models on the Claude sign-in.
    expect(models().map((m) => m.value)).toEqual([
      'claude:claude-sonnet-5-5',
      'claude:claude-sonnet-5-5',
    ]);

    state.project = 'game';
    state.choice = { provider: 'local', model: 'gemma3:4b' };
    chat.projectChanged();
    expect(model!.value).toBe('local:gemma3:4b');

    // A pick stays until the project or its model changes.
    model!.value = 'claude:claude-haiku-5-5';
    chat.projectChanged();
    expect(model!.value).toBe('claude:claude-haiku-5-5');
    state.project = 'site';
    state.choice = { provider: 'claude', model: 'claude-opus-5-5' };
    chat.projectChanged();
    expect(models().map((m) => m.value)).toEqual([
      'claude:claude-opus-5-5',
      'claude:claude-opus-5-5',
    ]);
  });

  it('opens the side panel beside a page, and the view anywhere else', () => {
    const { state, chat, panelRoot, showView } = setUp();
    state.page = { id: 'p1', title: 'Level design' };
    chat.toggle();
    expect(panelRoot.hidden).toBe(false);
    expect(panelRoot.textContent).toContain('Include the page “Level design”');
    expect(showView).not.toHaveBeenCalled();
    // The sidebar row does the same as Ctrl+J.
    state.rowClick!();
    expect(panelRoot.hidden).toBe(true);

    state.page = undefined;
    chat.toggle();
    expect(panelRoot.hidden).toBe(true);
    expect(showView).toHaveBeenCalledTimes(1);
  });

  it('checks every connection as it opens, so the model picker can mark them', () => {
    const { chat, call } = setUp();
    chat.toggle();
    expect(call).toHaveBeenCalledWith('connections.status');
    // A check on its way is shared, not started again.
    chat.toggle();
    expect(
      call.mock.calls.filter(([m]) => m === 'connections.status'),
    ).toHaveLength(1);
  });

  it('opens a new conversation full screen with what the panel had typed', () => {
    const { state, chat, panelRoot, viewRoot, showView } = setUp();
    state.page = { id: 'p1', title: 'Level design' };
    chat.toggle();
    panelRoot.querySelector<HTMLTextAreaElement>('.chat-input')!.value =
      'Plan the caves';
    [...panelRoot.querySelectorAll('button')]
      .find((b) => b.textContent === 'Full screen')!
      .click();
    expect(showView).toHaveBeenCalledWith(undefined);
    expect(panelRoot.hidden).toBe(true);
    expect(
      viewRoot.querySelector<HTMLTextAreaElement>('.chat-input')!.value,
    ).toBe('Plan the caves');
  });

  it('lists the models Codex and Copilot CLI list, the newest answer for each', async () => {
    const { chat, call, viewRoot } = setUp();
    const answers: Record<string, ((value: unknown) => void)[]> = {};
    call.mockImplementation(
      (method: string, params?: unknown) =>
        new Promise((resolve) => {
          const { harness = '' } = (params ?? {}) as { harness?: string };
          const key = `${method}:${harness}`;
          (answers[key] ??= []).push(resolve as (value: unknown) => void);
        }),
    );
    chat.toggle();
    chat.toggle();
    const copilot = answers['runs.models:copilot']!;
    expect(copilot).toHaveLength(2);
    expect(answers['runs.models:codex']).toHaveLength(2);
    // The second open's answer comes first; the older one lands after it.
    copilot[1]!({ models: [{ id: 'gpt-5.4', label: 'GPT-5.4' }] });
    await Promise.resolve();
    copilot[0]!({ models: [{ id: 'gpt-4.1', label: 'GPT-4.1' }] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const picker = viewRoot.querySelector<Picker>('.chat-model')!;
    expect(
      picker.choices
        .filter((c) => c.group === 'Copilot CLI')
        .map((c) => c.value),
    ).toEqual(['copilot:', 'copilot:gpt-5.4']);
  });
});
