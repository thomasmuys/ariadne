/**
 * Who a tool says it is signed in as (an email, an organisation, a plan),
 * made safe to show: the tool's output is not Ariadne's, so each part is
 * one short line.
 */

/** Longest part of the account kept; the output is the tool's, not ours. */
const MAX_ACCOUNT_PART_CHARS = 80;

/** One line of at most `MAX_ACCOUNT_PART_CHARS`, or undefined when empty. */
export function accountPart(
  text: string | null | undefined,
): string | undefined {
  const line = text
    ?.replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ACCOUNT_PART_CHARS);
  return line || undefined;
}

/** A plan's name from its id, such as `max` to `Max plan`. */
export function planName(id: string | null | undefined): string | undefined {
  const words = accountPart(id?.replace(/[_-]+/g, ' '));
  if (!words) return undefined;
  const name = words[0]!.toUpperCase() + words.slice(1);
  return /\bplan$/i.test(name) ? name : `${name} plan`;
}
