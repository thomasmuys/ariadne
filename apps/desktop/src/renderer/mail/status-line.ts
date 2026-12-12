import type { MailStatus } from '@ariadne/contracts';
import { runTime } from '../runs/run-time.ts';

/** What the Mail view shows instead of the inbox, if anything. */
export type MailScreen = 'loading' | 'connect' | 'inbox';

export function mailScreen(
  status: MailStatus | undefined,
  reconnecting: boolean,
): MailScreen {
  if (!status) return 'loading';
  if (status.state === 'none' || reconnecting) return 'connect';
  return 'inbox';
}

/** The short status beside the view's actions: a word, and when it last checked. */
export function statusWord(
  status: MailStatus | undefined,
  now = new Date(),
): string {
  switch (status?.state) {
    case undefined:
    case 'none':
      return '';
    case 'locked':
      return 'Not checked';
    case 'syncing':
      return 'Checking…';
    case 'error':
      return 'Not checked';
    case 'ready':
      return status.syncedAt
        ? `Checked ${runTime(status.syncedAt, now)}`
        : 'Checked';
  }
}

/** The problem to show above the inbox, if there is one. */
export function statusProblem(
  status: MailStatus | undefined,
): string | undefined {
  if (status?.state === 'error')
    return status.error ?? 'Ariadne could not check the mail.';
  // The app hands the host the password as soon as they connect, so a
  // lasting `locked` means this computer has none: a restored backup, or a
  // keychain that can't be read.
  if (status?.state === 'locked')
    return status.account?.signIn === 'microsoft'
      ? 'Waiting for the Microsoft sign-in. If this stays, sign in with Microsoft again.'
      : 'Ariadne needs this account’s app password on this computer.';
  if (status?.readChangesWaiting)
    return 'Read and unread changes are saved here. Ariadne will try again at the next check, or press Check now.';
  // Accounts connected before replies could be sent have no SMTP server.
  if (status?.account && !status.account.smtp)
    return 'Add the SMTP server to send replies from Ariadne.';
  return undefined;
}
