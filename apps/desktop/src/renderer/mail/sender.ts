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
