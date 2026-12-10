import type { Conversation, ConversationMessage } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { ConversationList, OpenConversation } from './conversation-state.ts';

const conversation = (
  id: string,
  updatedAt: string,
  status: Conversation['status'] = 'idle',
): Conversation => ({
  id,
  title: id,
  status,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt,
});

const message = (
  id: number,
  role: ConversationMessage['role'],
): ConversationMessage => ({
  id,
  role,
  text: `m${id}`,
  reads: [],
  created: [],
  error: null,
  at: '2026-12-01T00:00:00.000Z',
});

describe('ConversationList', () => {
  it('shows the most recently active first', () => {
    const list = new ConversationList();
    list.take(
      [
        conversation('a', '2026-12-01T10:00:00.000Z'),
        conversation('b', '2026-12-02T10:00:00.000Z'),
      ],
      0,
    );
    expect(list.shown().map((c) => c.id)).toEqual(['b', 'a']);
  });

  it('refuses a list fetched before a pushed change', () => {
    const list = new ConversationList();
    const askedAt = list.version;
    list.put(conversation('a', '2026-12-01T10:00:00.000Z', 'idle'));
    expect(
      list.take(
        [conversation('a', '2026-12-01T10:00:00.000Z', 'answering')],
        askedAt,
      ),
    ).toBe(false);
    expect(list.get('a')?.status).toBe('idle');
  });

  it('forgets a deleted conversation', () => {
    const list = new ConversationList();
    list.put(conversation('a', '2026-12-01T10:00:00.000Z'));
    list.remove('a');
    expect(list.shown()).toEqual([]);
  });
});

describe('OpenConversation', () => {
  it('keeps each message once, in order, from fetches and events', () => {
    const open = new OpenConversation('a', false);
    open.add(message(2, 'assistant'));
    open.take([message(1, 'user'), message(2, 'assistant')]);
    expect(open.messages().map((m) => m.id)).toEqual([1, 2]);
  });

  it('shows streamed text until the stored reply replaces it', () => {
    const open = new OpenConversation('a', false);
    open.progress({ step: 'Reading a page' });
    open.progress({ text: 'You ' });
    open.progress({ text: 'chose' });
    expect(open.live).toEqual({ text: 'You chose', step: 'Reading a page' });
    open.add(message(1, 'user'));
    expect(open.live).toBeDefined();
    open.add(message(2, 'assistant'));
    expect(open.live).toBeUndefined();
  });
});
