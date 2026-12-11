import {
  diffLinesLabel,
  MAX_RUN_PROMPT_CHARS,
  type RunComment,
} from '@ariadne/contracts';
import { RunError } from '../run-error.ts';

type Comment = Pick<RunComment, 'path' | 'from' | 'to' | 'quote' | 'text'>;

/** The longest run of backticks in `text`. */
function longestTicks(text: string): number {
  let longest = 0;
  let run = 0;
  for (const char of text) {
    run = char === '`' ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return longest;
}

/**
 * A fence that no run of backticks in `text` closes: one longer than the
 * longest it holds, and at least three.
 */
function fenceFor(text: string): string {
  return '`'.repeat(Math.max(3, longestTicks(text) + 1));
}

/** `text` as inline code, even when it holds backticks. */
function inlineCode(text: string): string {
  const ticks = '`'.repeat(longestTicks(text) + 1);
  return ticks.length > 1 ? `${ticks} ${text} ${ticks}` : `\`${text}\``;
}

/**
 * The message a review sends the agent: the user's note, then each comment
 * with its file, lines and the code it is on, in the order given.
 */
export function reviewMessage(
  comments: readonly Comment[],
  note: string,
): string {
  const parts: string[] = [];
  const trimmed = note.trim();
  if (comments.length === 0) return trimmed;
  parts.push(
    comments.length === 1
      ? 'I reviewed your changes and left a comment. Please address it.'
      : `I reviewed your changes and left ${comments.length} comments. Please address each of them.`,
  );
  if (trimmed) parts.push(trimmed);
  comments.forEach((comment, index) => {
    const fence = fenceFor(comment.quote);
    parts.push(
      [
        `${index + 1}. ${inlineCode(comment.path)}, ${diffLinesLabel(comment.from, comment.to)}:`,
        `${fence}diff`,
        comment.quote,
        fence,
        comment.text,
      ].join('\n'),
    );
  });
  const message = parts.join('\n\n');
  if (message.length > MAX_RUN_PROMPT_CHARS)
    throw new RunError(
      `This review is too long to send (${message.length.toLocaleString('en')} characters, at most ${MAX_RUN_PROMPT_CHARS.toLocaleString('en')}). Shorten or delete some comments.`,
    );
  return message;
}
