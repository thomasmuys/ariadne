import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import {
  KIND_LABELS,
  originOf,
  PERMISSION_KINDS,
  siteName,
  type SitePermissionsState,
} from '../../browser-tabs/site-permissions.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { createPopoverMenu } from '../popover-menu.ts';
import { createAdBlockSwitch } from './ad-block-switch.ts';
import { newerState } from './tab-display.ts';

export interface SitePermissionsMenu {
  /** Follows the active tab: the button is off while it shows no web page. */
  render(tab: BrowserTab | undefined): void;
}

/** The active tab's site and profile, or undefined when it shows no web page. */
function siteOf(
  tab: BrowserTab | undefined,
): { origin: string; profile: string } | undefined {
  const origin = tab?.url && !tab.error ? originOf(tab.url) : undefined;
  return tab && origin ? { origin, profile: tab.profile } : undefined;
}

/**
 * The address bar's **Site** button and its popover: the switch that
 * blocks ads and trackers on the active tab's site (`ad-block-switch.ts`),
 * what the site may use in its profile (Camera allowed, Location blocked),
 * and **Reset permissions**, after which the site asks again. Follows
 * changes from other windows and Settings while open.
 */
export function createSitePermissionsMenu(options: {
  toggle: HTMLButtonElement;
  panel: HTMLElement;
  api: Pick<
    AriadneBridge,
    | 'getSitePermissions'
    | 'onSitePermissions'
    | 'sitePermissionAction'
    | 'getAdBlock'
    | 'onAdBlock'
    | 'adBlockAction'
  >;
  active(): BrowserTab | undefined;
  /** Reloads the active tab. */
  reload(): void;
  onError(error: unknown): void;
}): SitePermissionsMenu {
  const { toggle, panel, api, active, onError } = options;
  const adBlock = createAdBlockSwitch({ api, reload: options.reload, onError });
  let state: SitePermissionsState | undefined;
  /** The site the user reset here, said instead of the empty list's words. */
  let resetSite: { origin: string; profile: string } | undefined;
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panel.id);
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Site settings');

  const heading = el('p', { className: 'browser-site-label' });
  const list = el('ul', { className: 'browser-permission-list' });
  list.setAttribute('aria-label', 'Permissions');
  const status = el('p', { className: 'browser-site-empty' });
  status.setAttribute('role', 'status');
  const reset = button('Reset permissions', () => {
    const site = siteOf(active());
    if (!site || reset.getAttribute('aria-disabled') === 'true') return;
    api.sitePermissionAction({ type: 'reset', ...site }).then(() => {
      resetSite = site;
      if (!panel.hidden) draw();
    }, onError);
  });
  reset.className = 'quiet small';
  const foot = el('div', { className: 'browser-site-foot' }, reset);
  panel.append(heading, adBlock.root, list, status, foot);

  const popover = createPopoverMenu({
    button: toggle,
    panel,
    onShow: () => {
      resetSite = undefined;
      draw();
      adBlock.load();
      api.getSitePermissions().then(take, onError);
    },
  });

  function take(next: SitePermissionsState): void {
    state = newerState(state, next);
    if (!panel.hidden) draw();
  }

  /** Lists the site's answers; the Reset button stays, so focus on it holds. */
  function draw(): void {
    const site = siteOf(active());
    if (!site) {
      popover.hide(false);
      return;
    }
    heading.textContent = siteName(site.origin);
    adBlock.render(site.origin);
    const answers =
      state?.sites.find(
        (one) => one.profile === site.profile && one.origin === site.origin,
      )?.answers ?? {};
    const rows = PERMISSION_KINDS.flatMap((kind) => {
      const answer = answers[kind];
      if (!answer) return [];
      return [
        el(
          'li',
          {},
          el('span', { textContent: KIND_LABELS[kind] }),
          el('span', {
            className: 'browser-permission-answer',
            textContent: answer === 'allow' ? 'Allowed' : 'Blocked',
          }),
        ),
      ];
    });
    list.replaceChildren(...rows);
    list.hidden = rows.length === 0;
    reset.setAttribute('aria-disabled', String(rows.length === 0));
    const wasReset =
      resetSite?.origin === site.origin && resetSite.profile === site.profile;
    status.hidden = rows.length > 0;
    status.textContent =
      rows.length > 0
        ? ''
        : wasReset
          ? `${siteName(site.origin)} will ask again next time.`
          : 'This site hasn’t asked to use anything yet.';
  }

  api.onSitePermissions(take);
  return {
    render(tab) {
      const site = siteOf(tab);
      toggle.disabled = !site;
      toggle.title = site
        ? `Ad blocking and what ${siteName(site.origin)} may use`
        : 'Ad blocking and what this site may use';
      if (!site) popover.hide(false);
      else if (!panel.hidden) draw();
    },
  };
}
