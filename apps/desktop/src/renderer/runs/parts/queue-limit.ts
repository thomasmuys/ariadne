import { MAX_RUN_QUEUE_LIMIT } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { el, option } from '../../dom.ts';

export interface QueueLimit {
  /** How many queued runs work at a time. */
  readonly select: HTMLSelectElement;
  /** Loads the limit; the choice stays off until it arrives. */
  load(): void;
  /** Turns the choice off until the next load. */
  disable(): void;
  /** Drops answers on their way. */
  cancel(): void;
}

/** The choice of how many queued runs work at a time, kept on the host. */
export function createQueueLimit(context: RunsContext): QueueLimit {
  const select = el('select', { className: 'field small new-run-limit' });
  for (let n = 1; n <= MAX_RUN_QUEUE_LIMIT; n += 1)
    select.append(option(String(n), String(n)));
  select.disabled = true;
  /** Bumped by every load or change of the limit. */
  let sequence = 0;

  function load(): void {
    const mine = ++sequence;
    context.api.call('runs.queueLimit', {}).then(
      ({ limit }) => {
        if (mine !== sequence) return;
        // Not under the user's hand while they pick one.
        if (document.activeElement !== select) select.value = String(limit);
        select.disabled = !context.connected;
      },
      (error: unknown) => {
        if (mine === sequence) context.onError(error);
      },
    );
  }

  select.addEventListener('change', () => {
    const limit = Number(select.value);
    const mine = ++sequence;
    context.api.call('runs.setQueueLimit', { limit }).then(
      (result) => {
        if (mine === sequence && document.activeElement !== select)
          select.value = String(result.limit);
      },
      (error: unknown) => {
        context.onError(error);
        if (mine === sequence) load();
      },
    );
  });

  return {
    select,
    load,
    disable() {
      select.disabled = true;
    },
    cancel() {
      sequence += 1;
    },
  };
}
