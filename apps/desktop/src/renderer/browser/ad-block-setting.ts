import type { AdBlockState } from '../../browser-tabs/ad-block.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { newerState } from './tab-display.ts';

/** What Settings says about the filter lists. */
export function listsNote(state: AdBlockState, now: Date): string {
  if (!state.on) return 'Ads and trackers load on every site.';
  const updated = state.listsUpdatedAt
    ? `The filter lists were updated ${when(new Date(state.listsUpdatedAt), now)}.`
    : 'The filter lists download the first time you browse.';
  if (!state.listsError) return updated;
  return `${updated} The last update failed (${state.listsError}); Ariadne tries again within an hour.`;
}

/** A day as the note says it: today, yesterday or its date. */
function when(at: Date, now: Date): string {
  const day = (date: Date) => date.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(at) === day(now)) return 'today';
  if (day(at) === day(yesterday)) return 'yesterday';
  return `on ${at.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

/**
 * Settings > Browser's ad blocking: the switch for every site and profile,
 * agents' too, how fresh the filter lists are, and the sites where the
 * Site menu turned it off, each with **Block again**. Follows changes from
 * the browser and other windows; a choice being sent stays shown until
 * main answers.
 */
export function mountAdBlockSetting(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'getAdBlock' | 'onAdBlock' | 'adBlockAction'>,
): SettingsPart {
  let state: AdBlockState | undefined;
  /** The switch's value on its way to main. */
  let pendingOn: boolean | undefined;
  const heading = el('h3', {
    className: 'settings-subhead',
    textContent: 'Ads and trackers',
    tabIndex: -1,
  });
  const box = el('input', { type: 'checkbox', id: 'browser-ad-block' });
  box.disabled = true;
  const note = el('p', { className: 'settings-intro' });
  const sitesIntro = el('p', {
    className: 'settings-intro',
    textContent:
      'Sites where you turned blocking off from the Site menu, before the address:',
  });
  const list = el('ul', { className: 'settings-site-permissions' });
  list.setAttribute('aria-label', 'Sites where ads load');
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    heading,
    el(
      'label',
      { className: 'setting-check', htmlFor: box.id },
      box,
      'Block ads and trackers in every profile, agents’ too',
    ),
    note,
    sitesIntro,
    list,
    message,
  );

  const fail = (error: unknown) => {
    message.textContent = errorText(error);
    message.hidden = false;
  };

  function row(site: string): HTMLLIElement {
    const again = button('Block again', () => {
      message.hidden = true;
      // The row goes once main answers: keep the keyboard in the section.
      heading.focus();
      api.adBlockAction({ type: 'site', site, blocked: true }).catch(fail);
    });
    again.className = 'quiet small';
    again.setAttribute('aria-label', `Block ads and trackers on ${site} again`);
    return el(
      'li',
      {},
      el('span', { className: 'settings-site-name', textContent: site }),
      again,
    );
  }

  function render(): void {
    if (!state) return;
    box.disabled = false;
    box.checked = pendingOn ?? state.on;
    note.textContent = listsNote(state, new Date());
    const shown = state.on && state.allowed.length > 0;
    sitesIntro.hidden = !shown;
    list.hidden = !shown;
    // A Block again being pressed stays: redraw only once focus left the list.
    if (list.contains(document.activeElement)) return;
    list.replaceChildren(...state.allowed.map(row));
  }
  list.addEventListener('focusout', (event) => {
    if (!list.contains(event.relatedTarget as Node | null)) render();
  });

  box.addEventListener('change', () => {
    const on = box.checked;
    pendingOn = on;
    message.hidden = true;
    api.adBlockAction({ type: 'set-on', on }).then(
      () => {
        if (pendingOn === on) pendingOn = undefined;
        render();
      },
      (error: unknown) => {
        if (pendingOn === on) pendingOn = undefined;
        fail(error);
        render();
      },
    );
  });

  const take = (next: AdBlockState) => {
    state = newerState(state, next);
    render();
  };
  api.onAdBlock(take);
  return { show: () => void api.getAdBlock().then(take, fail) };
}
