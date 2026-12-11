import { z } from 'zod';

/**
 * Reading what Claude Code prints when it starts or messages a cloud
 * session. A new session's start is written for a person in a terminal,
 * so its link is found in the text; a message to a session that exists
 * answers in JSON (`--output-format json`).
 */

/** Most of a terminal's output kept: the link comes early. */
export const MAX_TERMINAL_CHARS = 64 * 1024;

/** A cloud session, as its link on claude.ai names it. */
export interface CloudSession {
  id: string;
  url: string;
}

/**
 * Terminal control sequences: colours, cursor moves and window titles.
 * Each alternative is bounded, so a long untrusted run costs linear time.
 */
const CONTROL =
  // eslint-disable-next-line no-control-regex -- matches the terminal's own escape bytes
  /\x1b\[[0-9;?<>=!]{0,64}[ -/]{0,4}[@-~]|\x1b\][^\x07\x1b]{0,2048}(?:\x07|\x1b\\)|\x1b[@-Z\\-_78=>]/g;

/** What a terminal shows, without its control sequences. */
export function plainText(output: string): string {
  return output.replace(CONTROL, ' ');
}

const SESSION_LINK =
  /https:\/\/claude\.ai\/code\/((?:session|cse)_[A-Za-z0-9]{1,128})/;

/** The cloud session a terminal's text links to, if it shows one yet. */
export function sessionIn(text: string): CloudSession | undefined {
  const found = SESSION_LINK.exec(text);
  if (!found?.[1]) return undefined;
  return {
    id: found[1],
    url: `https://claude.ai/code/${found[1]}`,
  };
}

/**
 * Words for what stopped a cloud session from starting, from what the
 * terminal shows, when it shows something Ariadne knows; undefined if not.
 */
export function startProblem(text: string): string | undefined {
  // The terminal moves the cursor between words: any space between them.
  if (/trust\s+this\s+folder/i.test(text))
    return 'Claude Code asks whether you trust this folder first. Open a terminal in the folder, run `claude` once and trust it, then reply to try again.';
  if (
    /select\s+login\s+method|please\s+run\s+\/login|not\s+logged\s+in/i.test(
      text,
    )
  )
    return 'Claude Code is not signed in. Run `claude auth login` in a terminal and sign in with your Claude account, then reply to try again.';
  const error = /Error: ([^\r\n]{1,300})/.exec(text)?.[1]?.trim();
  return error
    ? `Claude Code could not start the cloud session: ${error}`
    : undefined;
}

/**
 * The line Claude Code prints when the cloud can't start from the branch
 * checked out (it was never pushed): it names where the session starts
 * instead.
 */
export function branchNote(text: string): string | undefined {
  return /Branch\s[^\r\n]{1,300}?\sis\s+not\s+on\s+GitHub[^\r\n]{0,300}/
    .exec(text)?.[0]
    ?.replace(/\s+/g, ' ')
    .trim();
}

/** `claude -p --cloud <id> --output-format json`'s answer. */
const SentAnswer = z.union([
  z.object({ ok: z.literal(true), session_id: z.string(), url: z.string() }),
  z.object({ ok: z.literal(false), error: z.string().optional() }),
]);

/** What a message to a cloud session came to, from what Claude Code printed. */
export function sentAnswer(
  output: string,
): { sent: CloudSession } | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(output.trim());
  } catch {
    return {
      error: `Claude Code did not say whether the cloud session got the message: ${output.trim().slice(0, 300) || 'it printed nothing'}`,
    };
  }
  const answer = SentAnswer.safeParse(json);
  if (!answer.success)
    return { error: 'Claude Code answered in a form Ariadne does not know.' };
  if (!answer.data.ok)
    return {
      error: `The cloud session did not take the message: ${answer.data.error ?? 'Claude Code gave no reason'}.`,
    };
  const session = sessionIn(answer.data.url);
  return session
    ? { sent: session }
    : { error: 'Claude Code answered with a link Ariadne does not know.' };
}
