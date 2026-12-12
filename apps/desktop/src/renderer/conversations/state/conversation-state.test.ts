import type { Conversation, ConversationMessage } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { ConversationList, OpenConversation } from './conversation-state.ts';

const PAGE = '00000000-0000-4000-8000-0000000000b1';

const conversation = (
  id: string,
  updatedAt: string,
  status: Conversation['status'] = 'idle',
): Conversation => ({
  id,
  title: id,
  status,
  ai: null,
  projectId: null,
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
  changes: [],
  memory: [],
  attachments: [],
  error: null,
  ai: null,
  hidden: false,
  told: null,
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
      list.fetching(),
    );
    expect(list.shown().map((c) => c.id)).toEqual(['b', 'a']);
  });

  it('refuses a list fetched before a pushed change', () => {
    const list = new ConversationList();
    const asked = list.fetching();
    list.put(conversation('a', '2026-12-01T10:00:00.000Z', 'idle'));
    expect(
      list.take(
        [conversation('a', '2026-12-01T10:00:00.000Z', 'answering')],
        asked,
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

  it('keeps a change undone when an older copy of its reply comes later', () => {
    const open = new OpenConversation('a', false);
    const change = (undone: boolean) => ({
      id: 7,
      kind: 'page-edited' as const,
      ref: { kind: 'page' as const, id: PAGE, title: 'Plan' },
      summary: 'Added to',
      undone,
    });
    open.add({ ...message(2, 'assistant'), changes: [change(true)] });
    open.take([{ ...message(2, 'assistant'), changes: [change(false)] }]);
    expect(open.messages()[0]!.changes).toEqual([change(true)]);
  });

  it('keeps a suggestion answered when an older copy of its reply comes later', () => {
    const open = new OpenConversation('a', false);
    const suggested = (status: 'suggested' | 'saved' | 'dismissed') => ({
      text: 'Their games use Godot.',
      status,
    });
    open.add({ ...message(2, 'assistant'), memory: [suggested('saved')] });
    open.take([
      { ...message(2, 'assistant'), memory: [suggested('suggested')] },
    ]);
    expect(open.messages()[0]!.memory).toEqual([suggested('saved')]);
    open.add({ ...message(2, 'assistant'), memory: [suggested('dismissed')] });
    expect(open.messages()[0]!.memory).toEqual([suggested('dismissed')]);
  });

  it('keeps streamed text when an earlier reply comes again after an undo', () => {
    const open = new OpenConversation('a', false);
    open.take([
      message(1, 'user'),
      message(2, 'assistant'),
      message(3, 'user'),
    ]);
    open.progress({ text: 'Working' });
    open.add(message(2, 'assistant'));
    expect(open.live?.text).toBe('Working');
  });
});

describe('OpenConversation fetches', () => {
  it('fetches again when a flip or an edit was pushed meanwhile', () => {
    const open = new OpenConversation('c', false);
    const asked = open.fetching();
    open.remove([2]);
    expect(
      open.take([message(1, 'user'), message(2, 'assistant')], asked),
    ).toBe(false);
    expect(open.messages().map((m) => m.id)).toEqual([]);
    const again = open.fetching();
    expect(open.take([message(1, 'user')], again)).toBe(true);
    expect(open.messages().map((m) => m.id)).toEqual([1]);
  });

  it('shows one answer and hides the others to its question', () => {
    const open = new OpenConversation('c', false);
    open.take([
      message(1, 'user'),
      message(2, 'assistant'),
      { ...message(3, 'assistant'), hidden: true },
    ]);
    open.showAnswer(3);
    expect(open.messages().map((m) => [m.id, m.hidden])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
  });
});
