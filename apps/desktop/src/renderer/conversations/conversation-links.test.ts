import type { Conversation, HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createConversationLinks } from './conversation-links.ts';

const ID = '00000000-0000-4000-8000-0000000000a1';

const conversation = (title: string, status = 'idle'): Conversation => ({
  id: ID,
  title,
  status: status as Conversation['status'],
  ai: null,
  projectId: null,
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T09:00:00.000Z',
});

function setup(answers: Conversation[][]) {
  const listeners = new Set<(event: HostEvent) => void>();
  const emit = (event: HostEvent) => listeners.forEach((l) => l(event));
  let onCall = () => {};
  const call = vi.fn(async () => {
    const answer = answers.shift() ?? [];
    onCall();
    await Promise.resolve();
    return answer;
  });
  const redraw = vi.fn();
  const open = vi.fn();
  const links = createConversationLinks({
    api: {
      call: call as never,
      onHostEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    open,
    redraw,
  });
  return {
    links,
    call,
    redraw,
    open,
    emit,
    during: (fn: () => void) => (onCall = fn),
  };
}

const changed = (c: Conversation): HostEvent => ({
  type: 'event',
  event: 'conversations.changed',
  data: { conversation: c },
});

describe('conversation links', () => {
  it('is not ready until loaded, so chips keep their stored title', async () => {
    const { links, redraw } = setup([[conversation('Ideas')]]);
    expect(links.chipOptions.conversationsReady()).toBe(false);
    await links.load();
    expect(links.chipOptions.conversationsReady()).toBe(true);
    expect(links.chipOptions.conversationTitle(ID)).toBe('Ideas');
    expect(redraw).toHaveBeenCalledTimes(1);
  });

  it('asks again when a change arrives while the list is on its way', async () => {
    const { links, call, emit, during } = setup([[], [conversation('New')]]);
    during(() => {
      during(() => {});
      emit(changed(conversation('New')));
    });
    await links.load();
    expect(call).toHaveBeenCalledTimes(2);
    expect(links.list().map((c) => c.title)).toEqual(['New']);
  });

  it('redraws chips for new titles and deletes, not for replies', async () => {
    const { links, redraw, emit } = setup([[conversation('Ideas')]]);
    await links.load();
    redraw.mockClear();
    emit(changed(conversation('Ideas', 'answering')));
    expect(redraw).not.toHaveBeenCalled();
    emit(changed(conversation('Plan')));
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(links.chipOptions.conversationTitle(ID)).toBe('Plan');
    emit({ type: 'event', event: 'conversations.deleted', data: { id: ID } });
    expect(redraw).toHaveBeenCalledTimes(2);
    expect(links.chipOptions.conversationTitle(ID)).toBeUndefined();
  });
});
