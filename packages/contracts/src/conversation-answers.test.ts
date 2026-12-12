import { describe, expect, it } from 'vitest';
import {
  answerGroups,
  lastQuestion,
  shownAnswer,
  shownMessages,
} from './conversation-answers.ts';
import type { ConversationMessage } from './conversations.ts';

const message = (
  id: number,
  role: ConversationMessage['role'],
  hidden = false,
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
  hidden,
  told: null,
  at: '2026-12-11T00:00:00.000Z',
});

describe('answers to a question', () => {
  const messages = [
    message(1, 'user'),
    message(2, 'assistant', true),
    message(3, 'assistant'),
    message(4, 'user'),
    message(5, 'assistant'),
  ];

  it('groups each question with its answers', () => {
    expect(
      answerGroups(messages).map((g) => [
        g.question?.id,
        g.answers.map((a) => a.id),
      ]),
    ).toEqual([
      [1, [2, 3]],
      [4, [5]],
    ]);
    expect(lastQuestion(messages)?.id).toBe(4);
  });

  it('reads the conversation with the answer shown for each question', () => {
    expect(shownMessages(messages).map((m) => m.id)).toEqual([1, 3, 4, 5]);
  });

  it('shows the newest answer when every one is hidden', () => {
    const answers = [
      message(2, 'assistant', true),
      message(3, 'assistant', true),
    ];
    expect(shownAnswer(answers)?.id).toBe(3);
    expect(shownAnswer([])).toBeUndefined();
  });
});
