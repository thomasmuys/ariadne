import {
  answerGroups,
  lastQuestion,
  type AttachmentInput,
  type ConversationAttachment,
  type ConversationMessage,
} from '@ariadne/contracts';
import { RpcError } from '../rpc.ts';
import { titleFrom } from './store.ts';

/*
 * Which messages Edit and Retry work on: only the last question can be
 * edited, and only its answers asked again, so nothing later in the
 * conversation was built on what they replace.
 */

/** The question Edit replaces: the conversation's last one, or a refusal. */
export function editedQuestion(
  messages: readonly ConversationMessage[],
  replaces: number,
): ConversationMessage {
  const last = lastQuestion(messages);
  if (last?.id !== replaces)
    throw new RpcError(
      'bad_request',
      'Only your last question can be edited. It changed meanwhile: look again.',
    );
  return last;
}

/**
 * The title the conversation takes when its question `edited` becomes
 * `text`: the new question's, when the edited one was the first and gave
 * the title it still has; undefined to keep it.
 */
export function editedTitle(
  {
    title,
    messages,
  }: { title: string; messages: readonly ConversationMessage[] },
  edited: ConversationMessage,
  text: string,
): string | undefined {
  const first = messages[0]?.id === edited.id;
  const next = titleFrom(text);
  return first && title === titleFrom(edited.text) && next !== title
    ? next
    : undefined;
}

/** Answer `answerId` with its question and every answer to that question. */
export function answersAround(
  messages: readonly ConversationMessage[],
  answerId: number,
): { question: ConversationMessage; answers: ConversationMessage[] } {
  const group = answerGroups(messages).find(({ answers }) =>
    answers.some((answer) => answer.id === answerId),
  );
  if (!group?.question)
    throw new RpcError('bad_request', 'That answer is gone');
  return { question: group.question, answers: group.answers };
}

/**
 * What Retry on `answerId` asks again: the answer, its question, which
 * must be the last, and that question's answers so far.
 */
export function retried(
  messages: readonly ConversationMessage[],
  answerId: number,
): {
  question: ConversationMessage;
  answer: ConversationMessage;
  answers: ConversationMessage[];
} {
  const { question, answers } = answersAround(messages, answerId);
  if (question.id !== lastQuestion(messages)?.id)
    throw new RpcError(
      'bad_request',
      'Only the answer to your last question can be asked again.',
    );
  const answer = answers.find((a) => a.id === answerId);
  if (!answer) throw new RpcError('bad_request', 'That answer is gone');
  return { question, answer, answers };
}

/** An attachment a question kept, as a question sends it again. */
export function attachmentInput(
  attachment: ConversationAttachment,
): AttachmentInput {
  return attachment.kind === 'file'
    ? { kind: 'file', id: attachment.id, name: attachment.name }
    : { kind: attachment.kind, id: attachment.id };
}
