import { z } from 'zod';

export const MailAddress = z.object({
  name: z.string(),
  address: z.string(),
});
export type MailAddress = z.infer<typeof MailAddress>;

/** Longest subject, sender name or address the host keeps, in characters. */
export const MAX_MAIL_FIELD_CHARS = 500;

/**
 * One mail address: a local part and a domain, with no spaces, control
 * characters, commas, semicolons, quotes or angle brackets that would let
 * it name a second recipient.
 */
const MAIL_ADDRESS_PATTERN = /^[^\s\p{Cc},;<>@"]+@[^\s\p{Cc},;<>@"]+$/u;

/** Whether `text` is one mail address the host will send to. */
export function isMailAddress(text: string): boolean {
  return text.length <= 320 && MAIL_ADDRESS_PATTERN.test(text);
}

/** Line breaks, other control characters and bidi overrides. */
const UNSAFE_IN_LINE =
  // eslint-disable-next-line no-control-regex -- control characters are what it removes
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;

/** A header value as one line: no control characters, spaces squeezed, capped. */
export function mailHeaderLine(value: string | undefined): string {
  return (value ?? '')
    .slice(0, MAX_MAIL_FIELD_CHARS * 4)
    .replace(UNSAFE_IN_LINE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MAIL_FIELD_CHARS);
}

/** One editable field entry. Quote separators so a name cannot add recipients. */
export function formatMailRecipient({ name, address }: MailAddress): string {
  const clean = mailHeaderLine(name);
  if (!clean) return address;
  const display = /[,;"<>\\]/.test(clean) ? JSON.stringify(clean) : clean;
  return `${display} <${address}>`;
}

/** Read exactly one mailbox, including bare addresses in older schedules. */
export function parseMailRecipient(entry: string): MailAddress | undefined {
  if (isMailAddress(entry)) return { name: '', address: entry };
  const start = entry.lastIndexOf('<');
  if (start < 0 || !entry.endsWith('>')) return;
  const address = entry.slice(start + 1, -1).trim();
  if (!isMailAddress(address)) return;
  let name = entry.slice(0, start).trim();
  if (name.startsWith('"')) {
    if (!/^"(?:[^"\\]|\\["\\])*"$/.test(name)) return;
    name = name.slice(1, -1).replace(/\\(["\\])/g, '$1');
  } else if (/[,;"<>]/.test(name)) return;
  return { name: mailHeaderLine(name), address };
}
