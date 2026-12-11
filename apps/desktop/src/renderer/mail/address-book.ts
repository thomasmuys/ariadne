import { isMailAddress, type MailAddress } from '@ariadne/contracts';

/** Letters typed before To suggests addresses. */
export const SUGGEST_AFTER_CHARS = 2;
/** Most addresses To suggests at once. */
const MOST_SUGGESTED = 8;

/**
 * The people the inbox's conversations hold, newest conversation first,
 * each address once with the name it came with there, the user left out.
 */
export function pastAddresses(
  people: readonly MailAddress[],
  me: string,
): MailAddress[] {
  const seen = new Set<string>([me.toLowerCase()]);
  const found: MailAddress[] = [];
  for (const person of people) {
    const key = person.address.toLowerCase();
    if (!isMailAddress(person.address) || seen.has(key)) continue;
    seen.add(key);
    found.push(person);
  }
  return found;
}

/** Lower case without accents, so `lea` finds Léa. */
const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The starts To matches: each word of the name, and each part of the address. */
function wordsOf({ name, address }: MailAddress): string[] {
  const lower = address.toLowerCase();
  return [
    lower,
    ...fold(name).split(/\s+/),
    ...lower.split(/[@._+-]/),
    lower.slice(lower.indexOf('@') + 1),
  ].filter(Boolean);
}

/**
 * Addresses one of whose words starts with `typed` (see `wordsOf`), newest
 * first, leaving out those already in To. `le` finds Léa Martin and
 * lea@example.com, not everyone at example.com.
 */
export function suggestAddresses(
  book: readonly MailAddress[],
  typed: string,
  exclude: readonly string[] = [],
): MailAddress[] {
  const query = fold(typed.trim());
  if (query.length < SUGGEST_AFTER_CHARS) return [];
  const taken = new Set(exclude.map((address) => address.toLowerCase()));
  return book
    .filter(
      (entry) =>
        !taken.has(entry.address.toLowerCase()) &&
        wordsOf(entry).some((word) => word.startsWith(query)),
    )
    .slice(0, MOST_SUGGESTED);
}

/** The To field cut at its commas and semicolons: done entries and the one being typed. */
export function splitRecipients(text: string): {
  done: string[];
  typing: string;
} {
  const parts = text.split(/[,;]/);
  const typing = parts.pop() ?? '';
  return {
    done: parts.map((part) => part.trim()).filter(Boolean),
    typing: typing.trim(),
  };
}

/** One entry as an address: `Ann <ann@example.com>` gives the part in brackets. */
function addressOf(entry: string): string {
  const bracket = /<([^<>]*)>\s*$/.exec(entry);
  return (bracket?.[1] ?? entry).trim();
}

/**
 * The addresses in the To field, or the entries that are not one. Repeats
 * count once.
 */
export function readRecipients(text: string): {
  addresses: string[];
  bad: string[];
} {
  const { done, typing } = splitRecipients(text);
  const entries = typing ? [...done, typing] : done;
  const addresses: string[] = [];
  const bad: string[] = [];
  for (const entry of entries) {
    const address = addressOf(entry);
    if (!isMailAddress(address)) bad.push(entry);
    else if (
      !addresses.some((other) => other.toLowerCase() === address.toLowerCase())
    )
      addresses.push(address);
  }
  return { addresses, bad };
}

/** The To field with the entry being typed replaced by `address`, ready for the next. */
export function withRecipient(text: string, address: string): string {
  const { done } = splitRecipients(text);
  return [...done, address].join(', ') + ', ';
}
