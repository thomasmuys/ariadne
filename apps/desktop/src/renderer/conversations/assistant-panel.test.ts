// @vitest-environment happy-dom
import type {
  Conversation,
  ConversationMessage,
  HostEvent,
} from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAssistantPanel, type OpenPage } from './assistant-panel.ts';

const ID = '00000000-0000-4000-8000-0000000000a1';
const PAGE = '00000000-0000-4000-8000-0000000000b1';

const conversation = (fields: Partial<Conversation> = {}): Conversation => ({
  id: ID,
  title: 'Level ideas',
  status: 'idle',
  ai: null,
  projectId: null,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
  ...fields,
});

const question: ConversationMessage = {
  id: 1,
  role: 'user',
  text: 'Shorten this',
  reads: [{ kind: 'page', id: PAGE, title: 'Level design' }],
  changes: [],
  memory: [],
  attachments: [],
  error: null,
  ai: null,
  hidden: false,
  told: null,
  at: '2026-12-10T09:00:00.000Z',
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp({ stored = [] as Conversation[] } = {}) {
  const listeners = new Set<(event: HostEvent) => void>();
  const call = vi.fn(async (method: string, params?: unknown) => {
    await Promise.resolve();
    switch (method) {
      case 'conversations.list':
        return stored;
      case 'conversations.search':
        return stored.slice(0, 1);
      case 'conversations.get':
        return { conversation: stored[0], messages: [question] };
      case 'conversations.send':
        return conversation({
          id: (params as { id: string }).id,
          status: 'answering',
        });
      default:
        return conversation();
    }
  });
  const root = document.createElement('aside');
  root.id = 'ai-panel';
  root.hidden = true;
  const before = document.createElement('button');
  document.body.replaceChildren(before, root);
  let page: OpenPage | undefined = {
    id: PAGE,
    title: 'Level design',
    selection: 'Three caves',
  };
  const saved = vi.fn(() => Promise.resolve());
  const openFullScreen = vi.fn();
  const panel = createAssistantPanel({
    root,
    api: {
      call: call as never,
      onHostEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    open: () => {},
    page: () => page,
    beforeSend: saved,
    openFullScreen,
    openConnection: () => {},
    onError: (error) => {
      throw error;
    },
  });
  panel.setConnected(true);
  const input = () => root.querySelector<HTMLTextAreaElement>('.chat-input')!;
  const ask = async (text: string) => {
    input().value = text;
    root.querySelector<HTMLFormElement>('.chat-ask')!.requestSubmit();
    await flush();
  };
  const sent = () =>
    call.mock.calls.filter(([method]) => method === 'conversations.send');
  const pressed = (name: string) =>
    [...root.querySelectorAll('button')]
      .find((b) => b.textContent === name)!
      .click();
  return {
    root,
    panel,
    before,
    call,
    saved,
    openFullScreen,
    ask,
    sent,
    pressed,
    emit: (event: HostEvent) => listeners.forEach((l) => l(event)),
    setPage: (next: OpenPage | undefined) => (page = next),
  };
}

describe('the assistant panel', () => {
  // A textarea takes no combobox role, so it may not say it is expanded
  // (axe's aria-allowed-attr); it points at the list it suggests from.
  it('names the question box and ties it to its mention list', () => {
    const t = setUp();
    t.panel.show();
    const box = t.root.querySelector<HTMLTextAreaElement>('.chat-input')!;
    expect(box.getAttribute('aria-label')).toBe('Ask the assistant');
    expect(box.hasAttribute('role')).toBe(false);
    expect(box.hasAttribute('aria-expanded')).toBe(false);
    expect(box.getAttribute('aria-autocomplete')).toBe('list');
    const list = document.getElementById(box.getAttribute('aria-controls')!);
    expect(list?.getAttribute('role')).toBe('listbox');
    box.value = '@lev';
    box.setSelectionRange(4, 4);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(box.hasAttribute('aria-expanded')).toBe(false);
  });

  it('asks about the open page after saving it, as a conversation', async () => {
    const t = setUp();
    t.before.focus();
    t.panel.show();
    expect(document.body.classList.contains('ai-open')).toBe(true);
    expect(t.root.textContent).toContain('Include the page “Level design”');

    await t.ask('Shorten this');
    expect(t.saved).toHaveBeenCalledTimes(1);
    expect(t.sent()).toHaveLength(1);
    expect(t.sent()[0]![1]).toMatchObject({
      text: 'Shorten this',
      page: { id: PAGE, selection: 'Three caves' },
    });

    t.panel.hide();
    expect(document.body.classList.contains('ai-open')).toBe(false);
  });

  it('asks without the page when the user turns it off, or none is open', async () => {
    const t = setUp();
    t.panel.show();
    t.root.querySelector<HTMLInputElement>('.assistant-page input')!.click();
    await t.ask('What is due today?');
    expect(t.sent()[0]![1]).not.toHaveProperty('page');
    expect(t.saved).not.toHaveBeenCalled();

    t.setPage(undefined);
    t.root.dispatchEvent(new Event('focusin'));
    expect(t.root.querySelector<HTMLElement>('.assistant-page')!.hidden).toBe(
      true,
    );
  });

  it('opens the same conversation full screen', async () => {
    const t = setUp();
    t.panel.show();
    await t.ask('Shorten this');
    const id = (t.sent()[0]![1] as { id: string }).id;
    t.root.querySelector<HTMLTextAreaElement>('.chat-input')!.value = 'More';
    t.pressed('Full screen');
    expect(t.openFullScreen).toHaveBeenCalledWith(id, 'More');
    expect(t.root.hidden).toBe(true);
  });

  it('opens a new conversation full screen with what was typed', () => {
    const t = setUp();
    t.panel.show();
    t.root.querySelector<HTMLTextAreaElement>('.chat-input')!.value = 'Draft';
    t.pressed('Full screen');
    expect(t.openFullScreen).toHaveBeenCalledWith(undefined, 'Draft');
  });

  it('finds conversations only in the open list and returns to its rows on Escape', async () => {
    const t = setUp({
      stored: [conversation(), conversation({ id: PAGE, title: 'Packing' })],
    });
    t.panel.show();
    await flush();
    const key = (key: string) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          ctrlKey: key === 'f',
          bubbles: true,
          cancelable: true,
        }),
      );
    expect(key('f')).toBe(true);
    t.pressed('Conversations');
    const first = () =>
      t.root.querySelector<HTMLButtonElement>(
        '.chat-list:not(.chat-found) .chat-item',
      )!;
    first().focus();
    expect(key('f')).toBe(false);
    const box = t.root.querySelector<HTMLInputElement>('.chat-find')!;
    expect(document.activeElement).toBe(box);
    box.value = 'level';
    box.dispatchEvent(new Event('input'));
    const hits = () => t.root.querySelectorAll('.chat-found .chat-item');
    await vi.waitFor(() => expect(hits()).toHaveLength(1));
    expect(t.call).toHaveBeenCalledWith(
      'conversations.search',
      expect.objectContaining({ query: 'level' }),
    );
    expect(hits()[0]?.textContent).toContain('Level ideas');
    key('ArrowDown');
    expect(document.activeElement).toBe(hits()[0]);
    key('Escape');
    expect(box.value).toBe('');
    expect(
      t.root.querySelectorAll('.chat-list:not([hidden]) .chat-item'),
    ).toHaveLength(2);
    expect(document.activeElement).toBe(first());
    key('f');
    box.value = 'packing';
    box.dispatchEvent(new Event('input'));
    key('Escape');
    expect(box.value).toBe('');
    expect(document.activeElement).toBe(first());
    expect(t.root.querySelector<HTMLElement>('.chat-side')!.hidden).toBe(false);
    t.panel.hide();
  });

  it('closes the list on Escape, then the panel, and gives focus back', async () => {
    const t = setUp();
    t.before.focus();
    t.panel.show();
    await flush();
    t.pressed('Conversations');
    const escape = () =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    escape();
    expect(t.root.querySelector<HTMLElement>('.chat-side')!.hidden).toBe(true);
    expect(t.root.hidden).toBe(false);
    escape();
    expect(t.root.hidden).toBe(true);
    expect(document.activeElement).toBe(t.before);
  });

  it('lists the conversations the Assistant view keeps, and opens one', async () => {
    const t = setUp({ stored: [conversation()] });
    t.panel.show();
    await flush();
    t.pressed('Conversations');
    const item = t.root.querySelector<HTMLButtonElement>('.chat-item')!;
    expect(item.textContent).toContain('Level ideas');
    item.click();
    await flush();
    expect(t.call).toHaveBeenCalledWith('conversations.get', { id: ID });
    // The question shows the page it was asked about.
    expect(t.root.querySelector('.chat-question')!.textContent).toContain(
      'About Level design',
    );
    expect(t.root.querySelector<HTMLElement>('.chat-side')!.hidden).toBe(true);
  });

  it('follows conversations started elsewhere', async () => {
    const t = setUp();
    t.panel.show();
    await flush();
    t.emit({
      type: 'event',
      event: 'conversations.changed',
      data: { conversation: conversation({ title: 'From the view' }) },
    });
    t.pressed('Conversations');
    expect(t.root.querySelector('.chat-item')!.textContent).toContain(
      'From the view',
    );
  });
});
