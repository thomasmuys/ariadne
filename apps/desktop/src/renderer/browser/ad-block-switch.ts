import { adBlockSite, type AdBlockState } from '../../browser-tabs/ad-block.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { newerState } from './tab-display.ts';

export interface AdBlockSwitch {
  /** The switch and its note, for the Site popover. */
  root: HTMLElement;
  /** Shows the switch for the page at `url` (the active tab's). */
  render(url: string): void;
  /** Asks main for the current state, for a popover that opens. */
  load(): void;
}

/**
 * The Site popover's **Block ads and trackers** switch: turns blocking off
 * or back on for the active tab's site, then reloads the tab so the change
 * shows. Off in Settings, it is off and says so. A choice being sent stays
 * shown until main answers.
 */
export function createAdBlockSwitch(options: {
  api: Pick<AriadneBridge, 'getAdBlock' | 'onAdBlock' | 'adBlockAction'>;
  /** Reloads the active tab, once its site's choice is kept. */
  reload(): void;
  onError(error: unknown): void;
}): AdBlockSwitch {
  const { api, onError } = options;
  let state: AdBlockState | undefined;
  let site: string | undefined;
  /** The choice on its way to main, for its site, shown over main's state. */
  let pending: { site: string; blocked: boolean } | undefined;

  const box = el('input', { type: 'checkbox', id: 'browser-ad-block-site' });
  const note = el('p', { className: 'browser-ad-block-note' });
  note.id = 'browser-ad-block-note';
  box.setAttribute('aria-describedby', note.id);
  const root = el(
    'div',
    { className: 'browser-ad-block' },
    el(
      'label',
      { className: 'setting-check', htmlFor: box.id },
      box,
      'Block ads and trackers',
    ),
    note,
  );
  root.hidden = true;

  function draw(): void {
    root.hidden = !state || !site;
    if (!state || !site) return;
    const blocked =
      pending?.site === site
        ? pending.blocked
        : state.on && !state.allowed.includes(site);
    box.checked = blocked;
    box.disabled = !state.on;
    note.textContent = !state.on
      ? 'Off for every site in Settings › Browser.'
      : blocked
        ? `Ads and trackers are blocked on ${site}.`
        : `Ads and trackers load on ${site}.`;
  }

  box.addEventListener('change', () => {
    if (!site) return;
    const sent = { site, blocked: box.checked };
    pending = sent;
    draw();
    api.adBlockAction({ type: 'site', ...sent }).then(
      () => {
        if (pending === sent) pending = undefined;
        draw();
        // Ads already on the page stay until it loads again.
        if (sent.site === site) options.reload();
      },
      (error: unknown) => {
        if (pending === sent) pending = undefined;
        draw();
        onError(error);
      },
    );
  });

  const take = (next: AdBlockState) => {
    state = newerState(state, next);
    draw();
  };
  api.onAdBlock(take);
  return {
    root,
    render(url) {
      site = adBlockSite(url);
      draw();
    },
    load: () => void api.getAdBlock().then(take, onError),
  };
}
