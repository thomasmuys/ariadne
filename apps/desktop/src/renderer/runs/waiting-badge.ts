import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { countWords, followNeedsYouCount } from '../needs-you/count.ts';

type WaitingBadgeApi = Pick<
  AriadneBridge,
  'call' | 'onHostEvent' | 'onHostState' | 'getHostState' | 'sendRunSeen'
>;

export interface WaitingBadgeOptions {
  /** The Agent runs row in the sidebar. */
  row: HTMLElement;
  api: WaitingBadgeApi;
  /** The run Agent runs shows now, if it shows one. */
  shownRun: () => string | undefined;
}

export interface WaitingBadge {
  /** The user opened run `id`: what it asks is read. */
  seen(id: string): void;
}

/**
 * The Needs you count on the Agent runs row: questions to answer, work to
 * review and recent failures, the same number in every window, from the
 * host's rule (`needsYouCount`). Opening a run marks what it asks read,
 * which closes its notification; the count stays until it is answered.
 */
export function createWaitingBadge({
  row,
  api,
  shownRun,
}: WaitingBadgeOptions): WaitingBadge {
  const badge = el('span', { className: 'nav-badge', hidden: true });
  badge.setAttribute('aria-hidden', 'true');
  row.append(badge);
  /** The run last marked read, so each opening asks the host once. */
  let read: string | undefined;

  function see(id: string): void {
    if (read === id) return;
    read = id;
    api.sendRunSeen({ runId: id });
    api.call('needsYou.markRead', { runId: id }).catch(() => {
      // Read again on the next opening or change.
      read = undefined;
    });
  }

  /** A run shown in a window in the background is not read yet. */
  function seeShown(): void {
    const shown = shownRun();
    if (shown && document.hasFocus()) see(shown);
  }

  function show(count: number): void {
    badge.hidden = count === 0;
    badge.textContent = String(count);
    if (count === 0) row.removeAttribute('aria-description');
    else row.setAttribute('aria-description', countWords(count));
  }

  followNeedsYouCount(api, ({ count }, pushed) => {
    show(count);
    if (!pushed) return;
    // Something new may wait in the run on screen.
    read = undefined;
    seeShown();
  });
  window.addEventListener('focus', seeShown);

  return {
    seen: see,
  };
}
