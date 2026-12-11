import type { ConversationMessage } from './conversations.ts';

/*
 * A question can have several answers: each Retry adds one, and the user
 * flips between them. The host builds later prompts from the answers shown,
 * and the app draws the same ones, so both read them through these.
 */

/** A question and the answers it got, oldest first. */
export interface AnswerGroup<
  M extends ConversationMessage = ConversationMessage,
> {
  /** Undefined for answers before any question (none are stored so). */
  question: M | undefined;
  answers: M[];
}

/** The messages as questions, each with its answers, in order. */
export function answerGroups<M extends ConversationMessage>(
  messages: readonly M[],
): AnswerGroup<M>[] {
  const groups: AnswerGroup<M>[] = [];
  for (const message of messages) {
    const last = groups.at(-1);
    if (message.role === 'user' || !last)
      groups.push({
        question: message.role === 'user' ? message : undefined,
        answers: message.role === 'user' ? [] : [message],
      });
    else last.answers.push(message);
  }
  return groups;
}

/**
 * The answer that shows for a question: the one not hidden, or the newest
 * when all are (a reply asked again that never came back).
 */
export function shownAnswer<M extends ConversationMessage>(
  answers: readonly M[],
): M | undefined {
  return answers.findLast((answer) => !answer.hidden) ?? answers.at(-1);
}

/** The conversation as it reads: every question and the answer shown for it. */
export function shownMessages<M extends ConversationMessage>(
  messages: readonly M[],
): M[] {
  return answerGroups(messages).flatMap(({ question, answers }) => {
    const answer = shownAnswer(answers);
    return [...(question ? [question] : []), ...(answer ? [answer] : [])];
  });
}

/** The conversation's last question, which Edit and Retry work on. */
export function lastQuestion<M extends ConversationMessage>(
  messages: readonly M[],
): M | undefined {
  return messages.findLast((message) => message.role === 'user');
}
