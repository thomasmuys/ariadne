import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { followHost } from '../follow-host.ts';
import { WaitingRuns } from './state/waiting-runs.ts';
import { latestAnswer } from '../latest-answer.ts';

export type WaitingBadgeApi = Pick<
  AriadneBridge,
  | 'call'
  | 'onHostEvent'
  | 'onHostState'
  | 'getHostState'
  | 'sendRunSeen'
  | 'onRunSeen'
  | 'getSeenQuestions'
>;

export interface WaitingBadgeOptions {
  /** The Agent runs row in the sidebar. */
  row: HTMLElement;
  api: WaitingBadgeApi;
  /** The run Agent runs shows now, if it shows one. */
  shownRun: () => string | undefined;
}

export interface WaitingBadge {
  /** The user opened run `id`: it no longer counts. */
  seen(id: string): void;
}

/**
 * A count on the Agent runs row of runs waiting for the user's answer, gone
 * once they are answered or the user has looked at them in any window.
 */
export function createWaitingBadge({
  row,
  api,
  shownRun,
}: WaitingBadgeOptions): WaitingBadge {
  const runs = new WaitingRuns();
  const badge = el('span', { className: 'nav-badge', hidden: true });
  badge.setAttribute('aria-hidden', 'true');
  row.append(badge);

  /** Marks run `id` seen here and tells the other windows. */
  function see(id: string): void {
    const questions = runs.seen(id);
    if (questions.length > 0) api.sendRunSeen({ runId: id, questions });
  }

  function render(): void {
    const shown = shownRun();
    // A run shown in a window in the background is not seen yet.
    if (shown && document.hasFocus()) see(shown);
    const count = runs.count();
    badge.hidden = count === 0;
    badge.textContent = String(count);
    if (count === 0) row.removeAttribute('aria-description');
    else
      row.setAttribute(
        'aria-description',
        count === 1 ? '1 run waits for you' : `${count} runs wait for you`,
      );
  }

  /** Only the newest list counts; pushed changes win over older answers. */
  const lists = latestAnswer();
  followHost(api, {
    load: () => {
      const asked = lists.ask();
      api.call('runs.list', {}).then(
        (list) => {
          if (asked.stale()) return;
          for (const run of list) runs.put(run);
          render();
        },
        // The badge waits for the next connection or change.
        () => undefined,
      );
    },
  });
  api.onHostEvent((event) => {
    if (event.event !== 'runs.changed') return;
    if (runs.put(event.data.run)) render();
  });
  api.onRunSeen(({ questions }) => {
    runs.addSeen(questions);
    render();
  });
  api.getSeenQuestions().then(
    (questions) => {
      runs.addSeen(questions);
      render();
    },
    // Main always answers; if not, this window counts on its own.
    () => undefined,
  );
  window.addEventListener('focus', render);

  return {
    seen(id) {
      see(id);
      render();
    },
  };
}
