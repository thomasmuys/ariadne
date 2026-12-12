// @vitest-environment happy-dom
import type {
  Conversation,
  ConversationMessage,
  HostEvent,
  ReplyChange,
} from '@ariadne/contracts';
import { NO_GIT } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useConnectionNames } from '../connection-names.ts';
import {
  resetIdentities,
  useIdentitySetup,
} from '../identities/identity-setup.ts';
import type { Picker } from '../picker/picker.ts';
import { testProject } from '../project-settings/fake-projects-host.ts';
import {
  createConversationsView,
  type ConversationsViewOptions,
} from './conversations-view.ts';

const ID = '00000000-0000-4000-8000-0000000000a1';
const PAGE = '00000000-0000-4000-8000-0000000000b1';
const PROJECT_ID = '00000000-0000-4000-8000-0000000000c1';

const conversation = (fields: Partial<Conversation> = {}): Conversation => ({
  id: ID,
  title: 'Inventory',
  status: 'idle',
  ai: null,
  projectId: null,
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T09:00:00.000Z',
  ...fields,
});

const message = (
  id: number,
  fields: Partial<ConversationMessage> = {},
): ConversationMessage => ({
  id,
  role: 'user',
  text: 'What did I decide?',
  reads: [],
  changes: [],
  memory: [],
  attachments: [],
  error: null,
  ai: null,
  hidden: false,
  told: null,
  at: '2026-12-09T09:00:00.000Z',
  ...fields,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const change = (undone = false): ReplyChange => ({
  id: 7,
  kind: 'page-edited',
  ref: { kind: 'page', id: PAGE, title: 'Game design' },
  summary: 'Added to',
  undone,
});

const reply = (undone = false) =>
  message(2, {
    role: 'assistant',
    text: 'Added a Risks section.',
    changes: [change(undone)],
  });

const MEMORY_PAGE = '5a9c3e21-7b4d-4f6a-8c2e-1d3f5b7a9c0e';

/** Whether the host's answer to a suggestion dismisses it. */
let dismissAnswer = false;

/** A reply that suggested remembering one fact. */
const suggesting = (status: 'suggested' | 'saved' | 'dismissed') =>
  message(2, {
    role: 'assistant',
    text: 'Noted.',
    memory: [{ text: 'Their games use Godot.', status }],
  });

/** The host's answer to an undo: the reply with that change undone. */
let undoAnswer = (): unknown => ({
  conversationId: ID,
  message: reply(true),
});

function setup(
  stored: Conversation[] = [],
  messages: ConversationMessage[] = [],
  onError: (error: unknown) => void = (error) => {
    throw error;
  },
  more: Partial<ConversationsViewOptions> = {},
) {
  const listeners = new Set<(event: HostEvent) => void>();
  const call = vi.fn(async (method: string, params?: unknown) => {
    await Promise.resolve();
    switch (method) {
      case 'conversations.list':
        return stored;
      case 'conversations.get':
        return { conversation: stored[0], messages };
      case 'conversations.undo':
        return undoAnswer();
      case 'conversations.answerMemory':
        return {
          conversationId: ID,
          message: suggesting(dismissAnswer ? 'dismissed' : 'saved'),
        };
      case 'memory.open':
        return { id: MEMORY_PAGE, title: 'Memory' };
      case 'conversations.send':
        return conversation({
          id: (params as { id: string }).id,
          status: 'answering',
        });
      default:
        return conversation();
    }
  });
  const copyText = vi
    .fn<(text: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const open = vi.fn();
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const view = createConversationsView({
    root,
    api: {
      call: call as never,
      copyText,
      onHostEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    open,
    openArtifacts: () => {},
    openConnection: () => {},
    onError,
    ...more,
  });
  view.setConnected(true);
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { root, view, call, open, emit, copyText };
}

const texts = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll(selector)].map((e) => e.textContent);

describe('the Assistant view', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('says which saved conversation it shows, and stars it', async () => {
    const onShown = vi.fn();
    const star = { element: document.createElement('button'), show: vi.fn() };
    const { root, view } = setup([conversation()], [], undefined, {
      onShown,
      star,
    });
    await view.show(ID);
    await flush();
    expect(onShown.mock.calls).toEqual([[ID]]);
    expect(star.show).toHaveBeenLastCalledWith(ID);
    expect(root.querySelector('.chat-pane-head')!.contains(star.element)).toBe(
      true,
    );

    const newButton = [...root.querySelectorAll('button')].find(
      (button) => button.textContent === 'New conversation',
    )!;
    newButton.click();
    expect(onShown).toHaveBeenLastCalledWith(undefined);
    expect(star.show).toHaveBeenLastCalledWith(undefined);

    // Leaving says nothing; coming back to one says it again.
    view.hide();
    onShown.mockClear();
    await view.show(ID);
    expect(onShown.mock.calls).toEqual([[ID]]);
  });

  it('starts a new conversation and lists it once asked', async () => {
    const { root, view, call, emit } = setup();
    await view.show();
    expect(texts(root, '.chat-intro')[0]).toMatch(
      /Claude subscription.*local model/,
    );
    expect(texts(root, '.chat-list-empty')[0]).toMatch(/kept here/);

    const input = root.querySelector('textarea')!;
    input.value = 'What did I decide?';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    const sent = call.mock.calls.find(([m]) => m === 'conversations.send');
    const id = (sent![1] as { id: string }).id;
    expect(sent![1]).toEqual({
      id,
      text: 'What did I decide?',
      attachments: [],
      projectId: null,
    });
    expect(input.value).toBe('');
    emit({
      type: 'event',
      event: 'conversation.message',
      data: { conversationId: id, message: message(1) },
    });
    expect(texts(root, '.chat-item-title')).toEqual(['Inventory']);
    expect(texts(root, '.chat-question')).toEqual(['What did I decide?']);
    expect(texts(root, '.chat-live .chat-step')).toEqual(['Thinking…']);
    expect(root.querySelector('button[type=submit]')!.textContent).toBe('Stop');
  });

  it("asks whoever is picked, or Claude Code's default", async () => {
    const { root, view, call } = setup();
    await view.show();
    const input = root.querySelector('textarea')!;
    const model = root.querySelector<Picker>('.chat-model')!;
    const newConversation = [...root.querySelectorAll('button')].find(
      (button) => button.textContent === 'New conversation',
    )!;
    // A new conversation starts with the default; `pick` changes it.
    const ask = async (text: string, pick?: string) => {
      newConversation.click();
      if (pick) model.value = pick;
      input.value = text;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await flush();
      const sent = call.mock.calls.filter(([m]) => m === 'conversations.send');
      return sent.at(-1)![1] as { ai?: unknown };
    };
    expect(model.value).toBe('');
    expect(model.textContent).toBe('Default model · Claude Code');
    expect(await ask('One')).not.toHaveProperty('ai');

    view.useDefault({ provider: 'claude', model: 'claude-sonnet-5-5' });
    expect((await ask('Two')).ai).toEqual({
      provider: 'claude',
      model: 'claude-sonnet-5-5',
    });
    // Gemini CLI, with its own default.
    expect((await ask('Three', 'gemini:')).ai).toEqual({ provider: 'gemini' });
    // Copilot CLI, with its own default, under its own name.
    const copilot = model.choices.find((c) => c.value === 'copilot:');
    expect(copilot).toMatchObject({ group: 'Copilot CLI' });
    expect((await ask('Copilot', 'copilot:')).ai).toEqual({
      provider: 'copilot',
    });
    // Then the models Copilot CLI lists, apart from the same models through
    // Claude Code or Codex.
    view.setToolModels('copilot', [
      { id: 'auto', label: 'Auto' },
      { id: 'gpt-5.4', label: 'GPT-5.4' },
    ]);
    expect(
      model.choices
        .filter((c) => c.group === 'Copilot CLI')
        .map((c) => [c.value, c.shown]),
    ).toEqual([
      ['copilot:', 'Default model · Copilot CLI'],
      ['copilot:auto', 'Auto · Copilot CLI'],
      ['copilot:gpt-5.4', 'GPT-5.4 · Copilot CLI'],
    ]);
    expect((await ask('Copilot GPT', 'copilot:gpt-5.4')).ai).toEqual({
      provider: 'copilot',
      model: 'gpt-5.4',
    });
    // Gemini CLI's models, once it lists them, after its own default.
    view.setToolModels('gemini', [
      { id: 'auto-gemini-3', label: 'Auto (Gemini 3)' },
    ]);
    expect(
      model.choices.filter((c) => c.group === 'Gemini CLI').map((c) => c.value),
    ).toEqual(['gemini:', 'gemini:auto-gemini-3']);
    expect((await ask('Gemini auto', 'gemini:auto-gemini-3')).ai).toEqual({
      provider: 'gemini',
      model: 'auto-gemini-3',
    });
    // Claude's current family until Claude Code lists its own, then those.
    expect(
      model.choices.some((c) => c.value === 'claude:claude-fable-5-2'),
    ).toBe(true);
    view.setToolModels('claude', [
      { id: 'claude-next-1', label: 'Claude Next 1' },
    ]);
    expect(
      model.choices
        .filter((c) => c.group === 'Claude Code')
        .map((c) => c.value),
    ).toEqual(['', 'claude:claude-next-1']);
    view.setToolModels('claude', [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    ]);
    // A conversation on a model the list no longer has keeps it.
    view.useDefault({ provider: 'copilot', model: 'gpt-4.1' });
    expect(model.textContent).toBe('gpt-4.1 · Copilot CLI');
    // Antigravity CLI is not offered yet, but a conversation using it keeps it.
    expect(model.choices.some((c) => c.value === 'antigravity:')).toBe(false);
    view.useDefault({ provider: 'antigravity' });
    expect(model.textContent).toBe('Default model · Antigravity CLI');
    expect((await ask('Three again')).ai).toEqual({ provider: 'antigravity' });
    // The local server's models.
    view.setLocalModels(['qwen3:8b']);
    expect((await ask('Four', 'local:qwen3:8b')).ai).toEqual({
      provider: 'local',
      model: 'qwen3:8b',
    });
    // Claude is listed once, on the sign-in, never through a key.
    expect(
      model.choices.filter((c) => c.text === 'Claude Opus 5.5'),
    ).toHaveLength(1);
    // One the list lacks shows under its own name.
    view.useDefault({ provider: 'local', model: 'gemma-9' });
    expect(model.textContent).toBe('gemma-9 · Local model server');
    view.useDefault(undefined);
    expect(model.value).toBe('');
  });

  it('names each tool by the project identity’s connection, and asks in that project', async () => {
    useConnectionNames({}, [
      {
        id: 'claude-0a1b2c3d',
        harness: 'claude',
        name: 'Claude at work',
        folder: '/w',
        own: true,
      },
    ]);
    const WORK = '00000000-0000-4000-8000-0000000000a2';
    useIdentitySetup({
      defaultId: '00000000-0000-4000-8000-0000000000a1',
      identities: [
        {
          id: '00000000-0000-4000-8000-0000000000a1',
          name: 'Personal',
          connections: { claude: 'claude', codex: 'codex', gemini: 'gemini' },
          git: NO_GIT,
          browserProfile: null,
        },
        {
          id: WORK,
          name: 'Work',
          connections: {
            claude: 'claude-0a1b2c3d',
            codex: 'codex',
            gemini: 'gemini',
          },
          git: NO_GIT,
          browserProfile: null,
        },
      ],
    });
    const dayJob = testProject('Day job', { id: PROJECT_ID, identityId: WORK });
    const { root, view, call } = setup([], [], undefined, {
      projects: { chosen: () => dayJob, all: () => [dayJob] },
    });
    await view.show();
    const model = root.querySelector<Picker>('.chat-model')!;
    expect(model.textContent).toBe('Default model · Claude at work');
    // Only the identity's connections: none added for another identity.
    expect(model.choices.some((c) => c.value.startsWith('claude-'))).toBe(
      false,
    );
    const input = root.querySelector<HTMLTextAreaElement>('.chat-input')!;
    input.value = 'Hi';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    const sent = call.mock.calls.find(([m]) => m === 'conversations.send');
    expect(sent![1]).toMatchObject({ projectId: PROJECT_ID });
    resetIdentities();
    useConnectionNames({});
  });

  it('keeps who answers in each conversation, whatever the default', async () => {
    const other = '00000000-0000-4000-8000-0000000000a2';
    const { root, view } = setup([
      conversation({ ai: { provider: 'claude', model: 'claude-haiku-5-5' } }),
      conversation({ id: other, title: 'Quests' }),
    ]);
    view.useDefault({ provider: 'claude', model: 'claude-opus-5-5' });
    await view.show(ID);
    const model = root.querySelector<Picker>('.chat-model')!;
    expect(model.value).toBe('claude:claude-haiku-5-5');
    // A new default leaves a conversation that has asked as it is.
    view.useDefault({ provider: 'local', model: 'gemma3' });
    expect(model.value).toBe('claude:claude-haiku-5-5');
    await view.show(other);
    expect(model.value).toBe('local:gemma3');
  });

  it('follows who answers when another pane asks, but not while the picker is open', async () => {
    const { root, view, emit } = setup([
      conversation({ ai: { provider: 'claude', model: 'claude-haiku-5-5' } }),
    ]);
    await view.show(ID);
    await flush();
    const model = root.querySelector<Picker>('.chat-model')!;
    expect(model.value).toBe('claude:claude-haiku-5-5');
    // The side panel asked a local model in the same conversation.
    emit({
      type: 'event',
      event: 'conversations.changed',
      data: {
        conversation: conversation({
          ai: { provider: 'local', model: 'gemma3:4b' },
        }),
      },
    });
    expect(model.value).toBe('local:gemma3:4b');
    // New local models wait until the user leaves the picker.
    model.focus();
    view.setLocalModels(['qwen3:8b']);
    expect(model.choices.map((c) => c.value)).not.toContain('local:qwen3:8b');
    model.blur();
    expect(model.choices.map((c) => c.value)).toContain('local:qwen3:8b');
    expect(model.value).toBe('local:gemma3:4b');
  });

  it('copies just the chosen code block and lets a failed copy be retried', async () => {
    const code = '  <a>& *literal*  \r\n\n\tend\n';
    const { view, root, copyText } = setup(
      [conversation()],
      [
        message(1),
        message(2, {
          role: 'assistant',
          text: 'Inline `x`\n```js\nfirst\n```\n```html\n' + code + '\n```',
        }),
      ],
    );
    await view.show(ID);
    await flush();
    expect(root.querySelectorAll('pre')).toHaveLength(2);
    const copies =
      root.querySelectorAll<HTMLButtonElement>('.chat-code button');
    expect(copies).toHaveLength(2);
    const copy = copies[1]!;
    copyText.mockRejectedValueOnce(new Error('Busy'));
    copy.click();
    await flush();
    expect(copy.textContent).toContain('Retry');
    copy.click();
    await flush();
    expect(copyText.mock.calls).toEqual([[code], [code]]);
    expect(copy.textContent).toBe('Copied');
    expect(copies[0]!.textContent).toBe('Copy');
  });

  it('folds runs separately and leaves failed calls visible across redraws', async () => {
    const tool = { label: 'Reading a page', failed: false, newGroup: false };
    const answer = message(2, {
      role: 'assistant',
      text: 'Done',
      tools: [
        tool,
        tool,
        tool,
        tool,
        { ...tool, failed: true, label: 'Editing a page' },
        tool,
        { ...tool, newGroup: true },
      ],
    });
    const { view, root, emit } = setup([conversation()], [message(1), answer]);
    await view.show(ID);
    await flush();
    expect(texts(root, '.chat-tools summary')).toEqual([
      'Used 4 tools',
      'Used 1 tool',
      'Used 1 tool',
    ]);
    expect(texts(root, '.chat-answer > .chat-error')).toEqual([
      'Failed: Editing a page',
    ]);
    const first = () => root.querySelector('details')!;
    expect(first().open).toBe(false);
    const summary = first().querySelector('summary')!;
    summary.focus();
    summary.click();
    expect(first().open).toBe(true);
    expect(first().querySelectorAll('li')).toHaveLength(4);
    emit({
      type: 'event',
      event: 'conversation.message',
      data: { conversationId: ID, message: { ...answer, text: 'Updated' } },
    });
    expect(root.textContent).toContain('Updated');
    expect(first().open).toBe(true);
    first().querySelector('summary')!.click();
    expect(first().open).toBe(false);
  });

  it('streams a reply, then shows it with links to what it read', async () => {
    const { root, view, open, emit } = setup(
      [conversation({ status: 'answering' })],
      [message(1)],
    );
    await view.show(ID);
    await flush();
    const progress = (data: { text?: string; step?: string }) =>
      emit({
        type: 'event',
        event: 'conversation.progress',
        data: { conversationId: ID, ...data },
      });
    progress({ step: 'Reading a page' });
    progress({ text: 'You chose ' });
    progress({ text: 'a **grid**.' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(texts(root, '.chat-live .chat-step')).toEqual(['Reading a page']);
    expect(texts(root, '.chat-live strong')).toEqual(['grid']);

    emit({
      type: 'event',
      event: 'conversation.message',
      data: {
        conversationId: ID,
        message: message(2, {
          role: 'assistant',
          text: `You chose a grid, see [Inventory](ariadne:page/${PAGE}).`,
          reads: [{ kind: 'page', id: PAGE, title: 'Inventory system' }],
        }),
      },
    });
    emit({
      type: 'event',
      event: 'conversations.changed',
      data: { conversation: conversation() },
    });
    expect(root.querySelector('.chat-live')).toBeNull();
    expect(texts(root, '.chat-refs a')).toEqual(['Inventory system']);
    expect(root.querySelector('button[type=submit]')!.textContent).toBe('Send');
    (root.querySelector('.chat-answer .chat-text a') as HTMLElement).click();
    expect(open).toHaveBeenCalledWith({ kind: 'page', id: PAGE });
  });

  it('says under a reply which Instructions and Memory it used, opening the version it got', async () => {
    const openVersion = vi.fn();
    const told = {
      at: '2026-12-09T09:00:00.000Z',
      instructions: {
        pageId: PAGE,
        versionId: 7,
        versionAt: '2026-12-09T08:00:00.000Z',
        chars: 120,
        cut: false,
        digest: 'a',
      },
      memory: {
        pageId: MEMORY_PAGE,
        versionId: null,
        versionAt: null,
        chars: 30,
        cut: false,
      },
      files: [],
    };
    const { root, view } = setup(
      [conversation()],
      [message(1), message(2, { role: 'assistant', text: 'Done.', told })],
      undefined,
      { openVersion },
    );
    await view.show(ID);
    await flush();
    expect(texts(root, '.chat-used a')).toEqual(['Instructions', 'Memory']);
    const [instructions, memory] =
      root.querySelectorAll<HTMLElement>('.chat-used a');
    expect(instructions!.title).toContain('120 characters');
    instructions!.click();
    expect(openVersion).toHaveBeenCalledWith(PAGE, 7);
    memory!.click();
    expect(openVersion).toHaveBeenLastCalledWith(MEMORY_PAGE, null);
  });

  it('shows why a reply stopped short', async () => {
    const { root, view } = setup(
      [conversation()],
      [
        message(1),
        message(2, { role: 'assistant', text: '', error: 'Stopped.' }),
      ],
    );
    await view.show(ID);
    await flush();
    expect(texts(root, '.chat-error')).toEqual(['Stopped.']);
  });

  it('starts afresh when the open conversation is deleted elsewhere', async () => {
    const { root, view, emit } = setup([conversation()], [message(1)]);
    await view.show(ID);
    await flush();
    emit({ type: 'event', event: 'conversations.deleted', data: { id: ID } });
    expect(texts(root, '.chat-title')).toEqual(['New conversation']);
    expect(root.querySelectorAll('.chat-item')).toHaveLength(0);
  });

  it('asks before deleting a conversation', async () => {
    const { root, view, call } = setup([conversation()], [message(1)]);
    await view.show(ID);
    await flush();
    const remove = [...root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Delete',
    )!;
    remove.click();
    expect(remove.textContent).toBe('Delete for good?');
    expect(call).not.toHaveBeenCalledWith('conversations.delete', { id: ID });
    remove.click();
    expect(call).toHaveBeenCalledWith('conversations.delete', { id: ID });
  });

  it('drops an answer that comes after the view was left', async () => {
    const { root, view } = setup([conversation()], [message(1)]);
    const shown = view.show(ID);
    view.hide();
    await shown;
    await flush();
    expect(root.hidden).toBe(true);
    expect(root.querySelectorAll('.chat-question')).toHaveLength(0);
  });

  it('renames the open conversation', async () => {
    const { root, view, call } = setup([conversation()], [message(1)]);
    await view.show(ID);
    await flush();
    [...root.querySelectorAll('button')]
      .find((b) => b.textContent === 'Rename')!
      .click();
    const field = root.querySelector<HTMLInputElement>('.chat-title-field')!;
    field.value = 'Grid decision';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(call).toHaveBeenCalledWith('conversations.rename', {
      id: ID,
      title: 'Grid decision',
    });
  });

  it('leaves the open conversation alone when another one changes', async () => {
    const { root, view, emit } = setup([conversation()], [message(1)]);
    await view.show(ID);
    await flush();
    const question = root.querySelector('.chat-question');
    emit({
      type: 'event',
      event: 'conversations.changed',
      data: {
        conversation: conversation({
          id: '00000000-0000-4000-8000-0000000000a9',
          title: 'Other',
          updatedAt: '2026-12-09T10:00:00.000Z',
        }),
      },
    });
    expect(texts(root, '.chat-item-title')).toEqual(['Other', 'Inventory']);
    expect(root.querySelector('.chat-question')).toBe(question);
  });

  it('lists what a reply changed and undoes one', async () => {
    const { root, view, call, open, emit } = setup(
      [conversation()],
      [message(1), reply()],
    );
    let answer!: () => void;
    undoAnswer = () =>
      new Promise((resolve) => {
        answer = () => resolve({ conversationId: ID, message: reply(true) });
      });
    await view.show(ID);
    await flush();
    expect(texts(root, '.chat-change-what')).toEqual(['Added to Game design']);
    (root.querySelector('.chat-change a') as HTMLElement).click();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: PAGE }));

    const undo = root.querySelector<HTMLButtonElement>('.chat-change button')!;
    expect(undo.getAttribute('aria-label')).toBe('Undo, Added to Game design');
    undo.focus();
    undo.click();
    expect(call).toHaveBeenCalledWith('conversations.undo', { changeId: 7 });
    const busy = root.querySelector<HTMLButtonElement>('.chat-change button')!;
    expect(busy.textContent).toBe('Undoing…');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    busy.click();
    expect(
      call.mock.calls.filter(([m]) => m === 'conversations.undo'),
    ).toHaveLength(1);
    expect(document.activeElement).toBe(busy);

    // The host's event comes before the answer; an older fetch after both.
    await flush();
    emit({
      type: 'event',
      event: 'conversation.message',
      data: { conversationId: ID, message: reply(true) },
    });
    answer();
    await flush();
    await flush();
    expect(texts(root, '.chat-change-state')).toEqual(['Undone']);
    expect(root.querySelector('.chat-change button')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('.chat-change a'));
    await view.catchUp();
    expect(texts(root, '.chat-change-state')).toEqual(['Undone']);
  });

  it('offers Undo again when it could not be done', async () => {
    const onError = vi.fn();
    const { root, view } = setup(
      [conversation()],
      [message(1), reply()],
      onError,
    );
    undoAnswer = () => Promise.reject(new Error('Could not undo that'));
    await view.show(ID);
    await flush();
    root.querySelector<HTMLButtonElement>('.chat-change button')!.click();
    await flush();
    await flush();
    expect(onError).toHaveBeenCalledWith(new Error('Could not undo that'));
    expect(texts(root, '.chat-change button')).toEqual(['Undo']);
  });

  it('saves a fact a reply suggested to the Memory page, and opens it', async () => {
    const { root, view, call, open } = setup(
      [conversation()],
      [message(1), suggesting('suggested')],
    );
    await view.show(ID);
    await flush();
    expect(texts(root, '.chat-change-what')).toEqual([
      'Their games use Godot.',
    ]);
    expect(texts(root, '.chat-change button')).toEqual([
      'Save to memory',
      'Dismiss',
    ]);
    const save = root.querySelector<HTMLButtonElement>('.chat-change button')!;
    expect(save.getAttribute('aria-label')).toBe(
      'Save to memory, Their games use Godot.',
    );
    save.focus();
    save.click();
    expect(call).toHaveBeenCalledWith('conversations.answerMemory', {
      messageId: 2,
      index: 0,
      save: true,
    });
    expect(document.activeElement?.textContent).toBe('Saving…');
    await flush();
    await flush();
    expect(texts(root, '.chat-change-state')).toEqual(['Saved']);
    // Focus stays on the row: on its Open Memory button now.
    const openMemory = document.activeElement as HTMLButtonElement;
    expect(openMemory.textContent).toBe('Open Memory');
    openMemory.click();
    await flush();
    await flush();
    expect(call).toHaveBeenCalledWith('memory.open');
    expect(open).toHaveBeenCalledWith({ kind: 'page', id: MEMORY_PAGE });

    // Opening Memory after the view was left goes nowhere.
    open.mockClear();
    openMemory.click();
    view.hide();
    await flush();
    await flush();
    expect(open).not.toHaveBeenCalled();
    await view.show(ID);
    await flush();

    // So does the Memory button in the header.
    open.mockClear();
    [...root.querySelectorAll<HTMLButtonElement>('.view-actions button')]
      .find((b) => b.textContent === 'Memory')!
      .click();
    await flush();
    await flush();
    expect(open).toHaveBeenCalledWith({ kind: 'page', id: MEMORY_PAGE });
  });

  it('dismisses a fact a reply suggested, keeping focus on its row', async () => {
    const { root, view, call } = setup(
      [conversation()],
      [message(1), suggesting('suggested')],
    );
    dismissAnswer = true;
    await view.show(ID);
    await flush();
    const dismiss = [
      ...root.querySelectorAll<HTMLButtonElement>('.chat-change button'),
    ].find((b) => b.textContent === 'Dismiss')!;
    dismiss.focus();
    dismiss.click();
    expect(call).toHaveBeenCalledWith('conversations.answerMemory', {
      messageId: 2,
      index: 0,
      save: false,
    });
    expect(texts(root, '.chat-change button')).toEqual([
      'Save to memory',
      'Dismissing…',
    ]);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Dismissing…, Their games use Godot.',
    );
    await flush();
    await flush();
    expect(texts(root, '.chat-change-state')).toEqual(['Not saved']);
    expect(document.activeElement?.textContent).toBe('Not saved');
    dismissAnswer = false;
  });

  it('asks This project or Everywhere in a project’s chat, the likely one picked', async () => {
    const PROJECT = '0b5e1f4a-2c3d-4e5f-8a9b-0c1d2e3f4a5b';
    const inProject = (
      status: 'suggested' | 'saved',
      scope: 'project' | 'everywhere',
    ) =>
      message(2, {
        role: 'assistant',
        text: 'Noted.',
        memory: [{ text: 'The jam ends on Sunday.', status, scope }],
      });
    const { root, view, call, open } = setup(
      [conversation({ projectId: PROJECT })],
      [message(1), inProject('suggested', 'project')],
    );
    await view.show(ID);
    await flush();
    expect(texts(root, '.chat-change button')).toEqual([
      'This project',
      'Everywhere',
      'Save to memory',
      'Dismiss',
    ]);
    const place = (name: string) =>
      [
        ...root.querySelectorAll<HTMLButtonElement>('.memory-place button'),
      ].find((b) => b.textContent === name)!;
    expect(place('This project').getAttribute('aria-pressed')).toBe('true');
    place('Everywhere').focus();
    place('Everywhere').click();
    expect(place('Everywhere').getAttribute('aria-pressed')).toBe('true');
    expect(place('This project').getAttribute('aria-pressed')).toBe('false');
    // The keyboard stays on the choice through the redraw.
    expect(document.activeElement).toBe(place('Everywhere'));
    root.querySelector<HTMLButtonElement>('[data-change$=":save"]')!.click();
    expect(call).toHaveBeenCalledWith('conversations.answerMemory', {
      messageId: 2,
      index: 0,
      save: true,
      scope: 'everywhere',
    });
    // Answers given selection in the transcript go to this project.
    expect(
      root.querySelector<HTMLElement>('.chat-transcript')?.dataset['projectId'],
    ).toBe(PROJECT);
    expect(
      root.querySelector('.chat-answer [data-remember]')?.textContent,
    ).toBe('Noted.');

    // Saved to the project, Open Memory opens the project's page.
    view.hide();
    const saved = setup(
      [conversation({ projectId: PROJECT })],
      [message(1), inProject('saved', 'project')],
    );
    await saved.view.show(ID);
    await flush();
    expect(texts(saved.root, '.chat-change-state')).toEqual([
      'Saved to project memory',
    ]);
    saved.root.querySelector<HTMLButtonElement>('.chat-change button')!.click();
    await flush();
    expect(saved.call).toHaveBeenCalledWith('projects.openMemory', {
      projectId: PROJECT,
    });
    expect(open).not.toHaveBeenCalled();
  });

  it('opens a conversation at the message a search found, and marks it', async () => {
    const { root, view } = setup([conversation()], [message(1), reply()]);
    await view.show({ id: ID, messageId: 2 });
    await flush();
    const found = root.querySelector<HTMLElement>('[data-message-id="2"]')!;
    expect(found.dataset['found']).toBe('true');
    expect(document.activeElement).toBe(found);
  });

  it('offers Save to page under answers with text, when given pages', async () => {
    const { root, view } = setup(
      [conversation()],
      [message(1), reply()],
      undefined,
      {
        saveTo: {
          pages: () => [],
          currentPage: () => undefined,
          project: () => undefined,
          showNotice: () => {},
        },
      },
    );
    await view.show(ID);
    await flush();
    expect(texts(root, '.chat-answer .chat-answer-bar button')).toContain(
      'Save to page',
    );
    expect(texts(root, '.chat-question button')).not.toContain('Save to page');
    expect(view.answers.canSave()).toBe(true);
    expect(view.answers.saveLast()).toBe(true);
    expect(document.activeElement?.closest('.chat-save-page')).not.toBeNull();
  });

  it('leaves the keyboard in the search box when asked to search as it opens', async () => {
    const { root, view } = setup([conversation()], []);
    const showing = view.show();
    view.focusSearch();
    await showing;
    await flush();
    expect(document.activeElement).toBe(root.querySelector('.chat-find'));
  });
});

describe('Edit, Retry and the answers to flip between', () => {
  beforeEach(() => vi.restoreAllMocks());

  const question = (id: number, text: string) => message(id, { text });
  const answer = (id: number, fields: Partial<ConversationMessage> = {}) =>
    message(id, { role: 'assistant', text: `Answer ${id}`, ...fields });
  const buttonNamed = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
    );

  async function opened(messages: ConversationMessage[]) {
    const found = setup([conversation()], messages);
    await found.view.show(ID);
    await flush();
    return found;
  }

  it('offers Edit and Retry only on the last question while idle', async () => {
    const { root, emit } = await opened([
      question(1, 'First'),
      answer(2),
      question(3, 'Second'),
      answer(4),
    ]);
    const edits = root.querySelectorAll('.chat-question-bar button');
    expect(edits).toHaveLength(1);
    expect(edits[0]!.closest('li')!.textContent).toContain('Second');
    expect(root.querySelectorAll('.chat-retry')).toHaveLength(1);
    expect(
      root.querySelector('.chat-retry')!.closest('li')!.textContent,
    ).toContain('Answer 4');

    emit({
      type: 'event',
      event: 'conversations.changed',
      data: { conversation: conversation({ status: 'answering' }) },
    });
    expect(root.querySelector('.chat-question-bar')).toBeNull();
    expect(root.querySelector('.chat-retry')).toBeNull();
  });

  it('edits the last question in the box and sends it in its place', async () => {
    const { root, call } = await opened([
      question(1, 'Add risks'),
      answer(2, { changes: [change()] }),
    ]);
    const input = root.querySelector('textarea')!;
    input.value = 'A draft';
    buttonNamed(root, 'Edit')!.click();
    expect(input.value).toBe('Add risks');
    expect(document.activeElement).toBe(input);
    const bar = root.querySelector<HTMLElement>('.chat-edit-bar')!;
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain('Send replaces it and its answer');
    // What the answer changed is listed with Undo before it goes.
    expect(bar.textContent).toContain('They stay unless you undo them');
    expect(buttonNamed(bar, 'Undo, Added to Game design')).toBeDefined();
    expect(root.querySelectorAll('.chat-replacing')).toHaveLength(2);

    input.value = 'Add a risks list';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    const sent = call.mock.calls.find(([m]) => m === 'conversations.send');
    expect(sent![1]).toMatchObject({ text: 'Add a risks list', replaces: 1 });
    // The draft set aside comes back once the edit is sent.
    expect(input.value).toBe('A draft');
    expect(bar.hidden).toBe(true);
  });

  it('edits with ↑ in an empty box, and Esc puts the draft back', async () => {
    const { root } = await opened([question(1, 'Hello'), answer(2)]);
    const input = root.querySelector('textarea')!;
    const up = new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      cancelable: true,
    });
    input.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true);
    expect(input.value).toBe('Hello');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(input.value).toBe('');
    expect(root.querySelector<HTMLElement>('.chat-edit-bar')!.hidden).toBe(
      true,
    );
    // ↑ in a box with text moves the caret as usual.
    input.value = 'typing';
    const again = new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      cancelable: true,
    });
    input.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it('retries with the same model, or another from its menu', async () => {
    const { root, call } = await opened([
      question(1, 'Hello'),
      answer(2, { ai: { provider: 'claude', model: 'claude-haiku-5-5' } }),
    ]);
    buttonNamed(root, 'Retry')!.click();
    await flush();
    expect(
      call.mock.calls.find(([m]) => m === 'conversations.retry')![1],
    ).toEqual({ answerId: 2, projectId: null });

    call.mockClear();
    buttonNamed(root, 'Ask another model')!.click();
    const menu = root.querySelector<HTMLElement>('.chat-retry-menu')!;
    expect(menu.hidden).toBe(false);
    const codex = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(codex.length).toBeGreaterThan(1);
    // Claude Code's own default is asked for by name, not left to the answer.
    codex[0]!.click();
    await flush();
    expect(
      call.mock.calls.find(([m]) => m === 'conversations.retry')![1],
    ).toEqual({ answerId: 2, ai: { provider: 'claude' }, projectId: null });
    // The menu and Retry go while it answers: the keyboard is in the box.
    expect(document.activeElement).toBe(root.querySelector('textarea'));
  });

  it('ends an edit when another window asks after it, keeping the text', async () => {
    const { root, emit } = await opened([question(1, 'Hello'), answer(2)]);
    const input = root.querySelector('textarea')!;
    buttonNamed(root, 'Edit')!.click();
    input.value = 'Hello there';
    emit({
      type: 'event',
      event: 'conversation.message',
      data: { conversationId: ID, message: question(3, 'Elsewhere') },
    });
    expect(root.querySelector<HTMLElement>('.chat-edit-bar')!.hidden).toBe(
      true,
    );
    expect(input.value).toBe('Hello there');
  });

  it('says a retried answer’s changes stay', async () => {
    const { root } = await opened([
      question(1, 'Add risks'),
      answer(2, { changes: [change()] }),
    ]);
    expect(texts(root, '.chat-retry-note')[0]).toMatch(/changes stay/);
  });

  it('flips between answers at once, and the host confirms', async () => {
    const { root, call, emit } = await opened([
      question(1, 'Pick a name'),
      answer(2, { hidden: true }),
      answer(3),
    ]);
    expect(texts(root, '.chat-answer-count')).toEqual(['2 of 2']);
    expect(texts(root, '.chat-answer .chat-text')).toEqual(['Answer 3']);
    const next = buttonNamed(root, 'Next answer')!;
    expect(next.getAttribute('aria-disabled')).toBe('true');

    buttonNamed(root, 'Previous answer')!.focus();
    buttonNamed(root, 'Previous answer')!.click();
    expect(texts(root, '.chat-answer-count')).toEqual(['1 of 2']);
    expect(texts(root, '.chat-answer .chat-text')).toEqual(['Answer 2']);
    // Focus stays on the button pressed, now at the first answer.
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Previous answer',
    );
    expect(
      call.mock.calls.find(([m]) => m === 'conversations.showAnswer')![1],
    ).toEqual({ answerId: 2 });

    // Another window flipped back: its events win.
    for (const [id, hidden] of [
      [2, true],
      [3, false],
    ] as const)
      emit({
        type: 'event',
        event: 'conversation.message',
        data: { conversationId: ID, message: answer(id, { hidden }) },
      });
    expect(texts(root, '.chat-answer-count')).toEqual(['2 of 2']);
  });

  it('shows no answer for the last question while it is asked again', async () => {
    const { root, emit } = await opened([question(1, 'Hello'), answer(2)]);
    emit({
      type: 'event',
      event: 'conversation.message',
      data: { conversationId: ID, message: answer(2, { hidden: true }) },
    });
    emit({
      type: 'event',
      event: 'conversations.changed',
      data: { conversation: conversation({ status: 'answering' }) },
    });
    expect(texts(root, '.chat-answer .chat-text')).toEqual([]);
    expect(root.querySelector('.chat-live')).not.toBeNull();
  });

  it('drops the messages an edit in another window replaced', async () => {
    const { root, emit } = await opened([question(1, 'Hello'), answer(2)]);
    emit({
      type: 'event',
      event: 'conversation.removed',
      data: { conversationId: ID, ids: [1, 2] },
    });
    expect(root.querySelector('.chat-intro')).not.toBeNull();
  });
});
