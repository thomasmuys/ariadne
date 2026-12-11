import type { HostEvent, UsageSubject, UsageTotals } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import { usageDetails, usageTotal } from './usage-text.ts';

export interface UsageLine {
  readonly element: HTMLElement;
  /** Shows what `id` spent, or nothing for none; asks again for a new id. */
  show(id: string | undefined): void;
  /** Asks again, as after the host restarted. */
  refresh(): void;
  dispose(): void;
}

/**
 * One line that says how many tokens a run or a conversation took and
 * what they would have cost at API prices, kept current as each model
 * turn ends and as prices change. `detailed` names every type of token;
 * otherwise the line gives the total and its tooltip the types.
 */
export function createUsageLine({
  api,
  kind,
  className,
  detailed,
}: {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  kind: UsageSubject['kind'];
  className: string;
  detailed: boolean;
}): UsageLine {
  const element = el('p', { className: `usage-line ${className}` });
  element.hidden = true;
  let shown: string | undefined;
  let open = true;
  /** The price table last heard of; a failed or busy update changes no cost. */
  let pricesSeen: string | undefined;
  const loads = latestAnswer(() => open);

  function render(totals: UsageTotals | undefined): void {
    const total = totals && usageTotal(totals);
    const details = totals && usageDetails(totals);
    element.hidden = total === undefined;
    element.title = detailed ? '' : (details ?? '');
    if (detailed || total === undefined) {
      element.textContent = details ?? '';
      return;
    }
    // The tooltip is out of reach of the keyboard: a screen reader reads
    // the types in place of the total.
    const shownTotal = el('span', { textContent: total });
    shownTotal.setAttribute('aria-hidden', 'true');
    element.replaceChildren(
      shownTotal,
      el('span', {
        className: 'visually-hidden',
        textContent: details ?? total,
      }),
    );
  }

  function load(): void {
    if (shown === undefined) return;
    const asked = loads.ask();
    api
      .call('usage.totals', { kind, id: shown })
      .then((totals) => {
        if (!asked.stale()) render(totals);
      })
      .catch(() => {
        // Usage is an extra on the header: without it, the line stays hidden.
        if (!asked.stale()) render(undefined);
      });
  }

  const stop = api.onHostEvent((event: HostEvent) => {
    // New prices change every cost: ask for the totals at them.
    if (event.event === 'usage.pricesChanged') {
      const table = `${event.data.source} ${event.data.updatedAt}`;
      if (pricesSeen !== undefined && table !== pricesSeen) load();
      pricesSeen = table;
      return;
    }
    if (event.event !== 'usage.changed') return;
    const { subject, totals } = event.data;
    if (subject.kind !== kind || subject.id !== shown) return;
    // Newer than any total still on its way.
    loads.drop();
    render(totals);
  });

  return {
    element,
    show(id) {
      if (id === shown) return;
      shown = id;
      loads.drop();
      render(undefined);
      load();
    },
    refresh: load,
    dispose() {
      open = false;
      loads.drop();
      stop();
    },
  };
}
