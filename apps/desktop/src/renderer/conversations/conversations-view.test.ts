// @vitest-environment happy-dom
import type {
  Conversation,
  ConversationMessage,
  HostEvent,
} from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationsView } from './conversations-view.ts';

const ID = '00000000-0000-4000-8000-0000000000a1';
const PAGE = '00000000-0000-4000-8000-0000000000b1';

const conversation = (fields: Partial<Conversation> = {}): Conversation => ({
  id: ID,
  title: 'Inventory',
  status: 'idle',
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
  created: [],
  error: null,
  at: '2026-12-09T09:00:00.000Z',
  ...fields,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(
  stored: Conversation[] = [],
  messages: ConversationMessage[] = [],
) {
  const listeners = new Set<(event: HostEvent) => void>();
  const call = vi.fn(async (method: string, params?: unknown) => {
    await Promise.resolve();
    switch (method) {
      case 'conversations.list':
        return stored;
      case 'conversations.get':
        return { conversation: stored[0], messages };
      case 'conversations.send':
        return conversation({
          id: (params as { id: string }).id,
          status: 'answering',
        });
      default:
        return conversation();
    }
  });
  const open = vi.fn();
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const view = createConversationsView({
    root,
    api: {
      call: call as never,
      onHostEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    open,
    onError: (error) => {
      throw error;
    },
  });
  view.setConnected(true);
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { root, view, call, open, emit };
}

const texts = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll(selector)].map((e) => e.textContent);

describe('the Chat view', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('starts a new conversation and lists it once asked', async () => {
    const { root, view, call, emit } = setup();
    await view.show();
    expect(texts(root, '.chat-intro')[0]).toMatch(/Claude subscription/);
    expect(texts(root, '.chat-list-empty')[0]).toMatch(/kept here/);

    const input = root.querySelector('textarea')!;
    input.value = 'What did I decide?';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    const sent = call.mock.calls.find(([m]) => m === 'conversations.send');
    const id = (sent![1] as { id: string }).id;
    expect(sent![1]).toEqual({ id, text: 'What did I decide?' });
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
});
