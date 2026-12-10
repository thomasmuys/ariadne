import type { MailAddress } from '@ariadne/contracts';

/** An address as one line: name and address, or the address alone. */
export function senderLine({ name, address }: MailAddress): string {
  if (name && address) return `${name} <${address}>`;
  return name || address || 'Unknown sender';
}
