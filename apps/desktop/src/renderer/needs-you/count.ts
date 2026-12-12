import type { AriadneBridge } from '../../ipc.ts';
import { followHost } from '../follow-host.ts';
import { latestAnswer } from '../latest-answer.ts';
import { plural } from '../plural.ts';

export type NeedsYouCountApi = Pick<
  AriadneBridge,
  'call' | 'onHostEvent' | 'onHostState' | 'getHostState'
>;

/**
 * Follows the Needs you count, the same in every window: asks the host on
 * every connect and takes each pushed `needsYou.changed`. `show` hears each
 * count, with `pushed` true when it came from a change rather than a load.
 */
export function followNeedsYouCount(
  api: NeedsYouCountApi,
  show: (count: number, pushed: boolean) => void,
): void {
  /** Only the newest count counts; a pushed one wins over older answers. */
  const counts = latestAnswer();
  followHost(api, {
    load: () => {
      const asked = counts.ask();
      api.call('needsYou.count').then(
        ({ count }) => {
          if (!asked.stale()) show(count, false);
        },
        // The count waits for the next connection or change.
        () => undefined,
      );
    },
  });
  api.onHostEvent((event) => {
    if (event.event !== 'needsYou.changed') return;
    counts.drop();
    show(event.data.count, true);
  });
}

/** The count in words, for screen readers: `3 things need you`. */
export function countWords(count: number): string {
  return count === 1
    ? '1 thing needs you'
    : `${plural(count, 'thing')} need you`;
}
