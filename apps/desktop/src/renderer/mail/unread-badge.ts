import type { MailStatus } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { followHost } from '../follow-host.ts';
import { latestAnswer } from '../latest-answer.ts';

export type UnreadBadgeApi = Pick<
  AriadneBridge,
  'call' | 'onHostEvent' | 'onHostState' | 'getHostState'
>;

/** What the Mail row's screen reader text says for `count` unread messages. */
export function unreadText(count: number): string {
  return count === 1 ? '1 unread message' : `${count} unread messages`;
}

/**
 * A count on the Mail row of unread messages in the inbox, as the host
 * keeps it: it drops once a message is opened in any window.
 */
export function createUnreadBadge(row: HTMLElement, api: UnreadBadgeApi): void {
  const badge = el('span', { className: 'nav-badge', hidden: true });
  badge.setAttribute('aria-hidden', 'true');
  row.append(badge);

  function render({ account, unread = 0 }: MailStatus): void {
    const count = account ? unread : 0;
    badge.hidden = count === 0;
    badge.textContent = String(count);
    if (count === 0) row.removeAttribute('aria-description');
    else row.setAttribute('aria-description', unreadText(count));
  }

  /** Pushed changes win over the answer to an older load. */
  const statuses = latestAnswer();
  followHost(api, {
    load: () => {
      const asked = statuses.ask();
      api.call('mail.status').then(
        (status) => {
          if (!asked.stale()) render(status);
        },
        // The badge waits for the next connection or change.
        () => undefined,
      );
    },
  });
  api.onHostEvent((event) => {
    if (event.event !== 'mail.changed') return;
    statuses.drop();
    render(event.data.status);
  });
}
