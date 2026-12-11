import type { MailAddress, MailSummary } from '@ariadne/contracts';

/** An address as one line: name and address, or the address alone. */
export function senderLine({ name, address }: MailAddress): string {
  if (name && address) return `${name} <${address}>`;
  return name || address || 'Unknown sender';
}

/** A message's subject as the app shows it, also when it has none. */
export function subjectLine(subject: string): string {
  return subject || '(no subject)';
}

/** The sender as lists show it: the name, else the address. */
export function senderName(message: Pick<MailSummary, 'from'>): string {
  return message.from.name || message.from.address || 'Unknown sender';
}

/**
 * Who is in a conversation, as its row shows it: one person by name, more
 * by first name, the user as "me", as mail apps write "Ann, Bob, me".
 */
export function peopleLine(people: readonly MailAddress[], me: string): string {
  const mine = (person: MailAddress) =>
    me !== '' && person.address.toLowerCase() === me.toLowerCase();
  if (people.length === 1 && people[0] && !mine(people[0]))
    return senderName({ from: people[0] });
  const names = people.map((person) => {
    if (mine(person)) return 'me';
    const first = person.name.trim().split(/\s+/)[0];
    return first || person.address.split('@')[0] || 'Unknown sender';
  });
  return names.join(', ') || 'Unknown sender';
}
