import type { MailStatus } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';

/** What Settings says about the mail account. */
export function mailSummary(status: MailStatus | undefined): string {
  if (!status) return 'Mail shows here once Ariadne is connected.';
  return status.account
    ? `Connected as ${status.account.user}.`
    : 'No mail account connected.';
}

/**
 * Settings > Mail: which account is connected. Connecting, reconnecting and
 * disconnecting happen in Mail itself, which this opens.
 */
export const mailSection: SettingsSection = {
  id: 'mail',
  label: 'Mail',
  group: 'Apps',
  description:
    'Mail reads one inbox over IMAP, sorts it, and drafts replies with your AI provider.',
  keywords: ['inbox', 'email', 'account', 'imap', 'outlook'],
  mount(root, { api, connected, openView, onError }) {
    const summary = el('p', { className: 'settings-status' });
    const open = button('Open Mail', () => openView('mail'));
    root.append(summary, el('div', { className: 'settings-actions' }, open));
    /** Answers to older requests are dropped (AGENTS.md: stale answers). */
    let sequence = 0;

    function load(): void {
      const mine = ++sequence;
      if (!connected()) {
        summary.textContent = mailSummary(undefined);
        return;
      }
      api.call('mail.status', {}).then((status) => {
        if (mine === sequence) summary.textContent = mailSummary(status);
      }, onError);
    }

    summary.textContent = mailSummary(undefined);
    return { show: load, hide: () => void ++sequence };
  },
};
