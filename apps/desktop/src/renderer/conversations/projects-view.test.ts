// @vitest-environment happy-dom
import type { Conversation, HostEvent, Project } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetIdentities } from '../identities/identity-setup.ts';
import { testProject } from '../project-settings/fake-projects-host.ts';
import { createConversationsView } from './conversations-view.ts';

const game = testProject('Game', { icon: '🎮' });
const book = testProject('Book');

const chat = (n: number, projectId: string | null): Conversation => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  title: `Chat ${n}`,
  status: 'idle',
  ai: null,
  projectId,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: `2026-12-10T09:0${n}:00.000Z`,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => resetIdentities());

// Move to project floats its menu as a popover, which this DOM may lack.
HTMLElement.prototype.showPopover ??= function show() {};
HTMLElement.prototype.hidePopover ??= function hide() {};

/** The Assistant view over a host that keeps `stored` and moves them as asked. */
function setup(stored: Conversation[], chosen: Project | undefined) {
  const listeners = new Set<(event: HostEvent) => void>();
  const emit = (conversation: Conversation) => {
    for (const listener of listeners)
      listener({
        type: 'event',
        event: 'conversations.changed',
        data: { conversation },
      });
  };
  const call = vi.fn(async (method: string, params?: unknown) => {
    await Promise.resolve();
    switch (method) {
      case 'conversations.list':
        return stored;
      case 'conversations.get':
        return { conversation: stored[0], messages: [] };
      case 'conversations.move': {
        const { id, projectId } = params as {
          id: string;
          projectId: string | null;
        };
        const moved = { ...stored.find((c) => c.id === id)!, projectId };
        stored = stored.map((c) => (c.id === id ? moved : c));
        emit(moved);
        return moved;
      }
      case 'conversations.send':
        return { ...chat(9, chosen?.id ?? null), status: 'answering' };
      default:
        return null;
    }
  });
  const showNotice = vi.fn();
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const view = createConversationsView({
    root,
    api: {
      call: call as never,
      copyText: () => Promise.resolve(),
      onHostEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    open: () => {},
    openArtifacts: () => {},
    openConnection: () => {},
    projects: { chosen: () => chosen, all: () => [game, book] },
    showNotice,
    onError: (error) => {
      throw error;
    },
  });
  view.setConnected(true);
  return { root, view, call, showNotice };
}

/** The list as it reads: labels, notes and each row's title and meta line. */
const listed = (root: HTMLElement) =>
  [
    ...root.querySelectorAll(
      '.chat-list:not(.chat-found) > li:not([aria-hidden])',
    ),
  ]
    .map((li) =>
      li.querySelector('.chat-item-title')
        ? `${li.querySelector('.chat-item-title')!.textContent} · ${li.querySelector('.chat-item-meta')!.textContent?.split(' · ')[0]}`
        : (li.textContent ?? ''),
    )
    .filter(Boolean);

describe('the Assistant view in a project', () => {
  it('lists the chosen project’s conversations first, and names the others’ projects', async () => {
    const { root, view } = setup(
      [chat(1, book.id), chat(2, game.id), chat(3, null)],
      game,
    );
    await view.show();
    await flush();
    expect(listed(root)).toEqual([
      '🎮 Game',
      expect.stringMatching(/^Chat 2 · /),
      'Other conversations',
      expect.stringMatching(/^Chat 3 · /),
      'Chat 1 · Book',
    ]);
  });

  it('starts a conversation in the chosen project', async () => {
    const { view, call } = setup([], game);
    await view.show();
    view.startNew('Where do bosses spawn?');
    const box = document.querySelector<HTMLTextAreaElement>('.chat-input')!;
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    expect(call).toHaveBeenCalledWith(
      'conversations.send',
      expect.objectContaining({ projectId: game.id }),
    );
  });

  it('moves the open conversation to another project, with Undo', async () => {
    const first = chat(2, game.id);
    const { root, view, call, showNotice } = setup([first], game);
    await view.show(first.id);
    await flush();
    expect(view.answers.canMove()).toBe(true);
    // The header names the project it is in.
    expect(root.querySelector('.chat-move')!.textContent).toBe('🎮 Game');
    expect(view.answers.moveToProject()).toBe(true);
    const items = [
      ...root.querySelectorAll<HTMLElement>('.chat-move-menu .menu-item'),
    ];
    expect(items.map((i) => i.textContent)).toEqual([
      '🎮 Game',
      'Book',
      'No project',
    ]);
    expect(items[0]!.getAttribute('aria-checked')).toBe('true');
    items[1]!.click();
    await flush();
    expect(call).toHaveBeenCalledWith('conversations.move', {
      id: first.id,
      projectId: book.id,
    });
    // It leaves the project's group at once, for Other conversations.
    expect(listed(root)).toContain('Chat 2 · Book');
    expect(root.querySelector('.chat-move')!.textContent).toBe('Book');
    const [text, undo] = showNotice.mock.lastCall as [
      string,
      { label: string; run(): void },
    ];
    expect(text).toBe('Moved “Chat 2” to Book.');
    expect(undo.label).toBe('Undo');
    undo.run();
    await flush();
    expect(call).toHaveBeenLastCalledWith('conversations.move', {
      id: first.id,
      projectId: game.id,
    });
    expect(listed(root)[1]).toMatch(/^Chat 2 · /);
  });

  it('treats a project deleted since the list came as none', async () => {
    const first = chat(2, '00000000-0000-4000-8000-0000000000ee');
    const { root, view, call } = setup([first], game);
    await view.show(first.id);
    await flush();
    expect(root.querySelector('.chat-move')!.textContent).toBe('No project');
    view.answers.moveToProject();
    const items = [
      ...root.querySelectorAll<HTMLElement>('.chat-move-menu .menu-item'),
    ];
    expect(items.at(-1)!.getAttribute('aria-checked')).toBe('true');
    items[0]!.click();
    await flush();
    expect(call).toHaveBeenCalledWith('conversations.move', {
      id: first.id,
      projectId: game.id,
    });
  });

  it('offers no move for a new conversation', async () => {
    const { root, view } = setup([], game);
    await view.show();
    expect(view.answers.canMove()).toBe(false);
    expect(view.answers.moveToProject()).toBe(false);
    expect(root.querySelector<HTMLElement>('.chat-move')?.hidden).toBe(true);
  });
});
