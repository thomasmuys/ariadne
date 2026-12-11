import type { MailStatus } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { latestAnswer } from '../latest-answer.ts';

/** What Settings says about the mail account. */
export function mailSummary(status: MailStatus | undefined): string {
  if (!status) return 'Mail shows here once Ariadne is connected.';
  if (!status.account) return 'No mail account connected.';
  const { user } = status.account;
  // A failed sign-in must not read as a working account.
  return status.state === 'error'
    ? `${user} needs attention in Mail: ${status.error ?? 'it could not sync.'}`
    : `Connected as ${user}.`;
}

/** Where snoozed and scheduled mail are kept, as Settings says it. */
const LATER_WHERE =
  'Snoozed and scheduled mail are kept in Ariadne on this computer, not on the mail server. Other mail apps still show snoozed mail in the inbox. Scheduled mail goes out only while Ariadne runs; mail due while it was closed goes at its next start, and Ariadne says so.';

/**
 * Settings > Mail: which account is connected. Connecting, reconnecting and
 * disconnecting happen in Mail itself, which this opens.
 */
export const mailSection: SettingsSection = {
  id: 'mail',
  label: 'Mail',
  group: 'Apps',
  description:
    'Mail reads one inbox over IMAP, sorts it, and drafts replies with your AI subscription or local model.',
  keywords: ['inbox', 'email', 'account', 'imap', 'outlook'],
  settings: [
    {
      label: 'Mail account',
      help: 'Connect or change your inbox in Mail.',
      keywords: ['connect', 'imap', 'smtp', 'password'],
      anchor: 'settings-open-mail',
    },
    {
      label: 'Snoozed and scheduled mail',
      help: 'Kept in Ariadne on this computer; scheduled mail goes out while Ariadne runs.',
      keywords: ['snooze', 'later', 'schedule', 'send later', 'remind'],
      anchor: 'settings-mail-later',
    },
  ],
  mount(root, { api, connected, openView, onError }) {
    const summary = el('p', { className: 'settings-status' });
    const open = button('Open Mail', () => openView('mail'), {
      id: 'settings-open-mail',
    });
    const later = el('p', {
      id: 'settings-mail-later',
      className: 'settings-intro',
      textContent: LATER_WHERE,
    });
    root.append(
      summary,
      el('div', { className: 'settings-actions' }, open),
      el('h3', {
        className: 'settings-subhead',
        textContent: 'Snoozed and scheduled mail',
      }),
      later,
    );
    /** Answers to older requests are dropped. */
    const statuses = latestAnswer();

    function load(): void {
      const asked = statuses.ask();
      if (!connected()) {
        summary.textContent = mailSummary(undefined);
        return;
      }
      api.call('mail.status', {}).then((status) => {
        if (!asked.stale()) summary.textContent = mailSummary(status);
      }, onError);
    }

    summary.textContent = mailSummary(undefined);
    return { show: load, hide: () => statuses.drop() };
  },
};
