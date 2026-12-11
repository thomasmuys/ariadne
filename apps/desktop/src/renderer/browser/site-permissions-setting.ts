import type { BrowserProfiles } from '../../browser-tabs/profiles.ts';
import {
  answerSummary,
  siteName,
  type SitePermission,
  type SitePermissionsState,
} from '../../browser-tabs/site-permissions.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { newerState } from './tab-display.ts';

/** How a site's row names it: the site, and its profile when there are several. */
export function siteRowName(
  site: Pick<SitePermission, 'origin' | 'profile'>,
  profiles: BrowserProfiles | undefined,
): string {
  const name = siteName(site.origin);
  if (!profiles || profiles.profiles.length < 2) return name;
  const profile = profiles.profiles.find(({ id }) => id === site.profile);
  return `${name} · ${profile?.name ?? site.profile}`;
}

/**
 * Settings > Browser's list of every site the user allowed or blocked from
 * using the camera, microphone, notifications, location or clipboard, in
 * each profile, with **Reset** to have it ask again. Follows changes from
 * the browser and other windows; a reset moves the keyboard to the list.
 */
export function mountSitePermissionsSetting(
  root: HTMLElement,
  api: Pick<
    AriadneBridge,
    | 'getSitePermissions'
    | 'onSitePermissions'
    | 'sitePermissionAction'
    | 'getBrowserProfiles'
    | 'onBrowserProfiles'
  >,
): SettingsPart {
  let state: SitePermissionsState | undefined;
  let profiles: BrowserProfiles | undefined;
  const heading = el('h3', {
    className: 'settings-subhead',
    id: 'browser-site-permissions',
    textContent: 'Site permissions',
    tabIndex: -1,
  });
  const list = el('ul', { className: 'settings-site-permissions' });
  list.setAttribute('aria-label', 'Site permissions');
  const empty = el('p', {
    className: 'settings-intro',
    textContent:
      'No site has asked yet. When one asks to use your camera, microphone, notifications, location or clipboard, your answer shows here.',
  });
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    heading,
    el('p', {
      className: 'settings-intro',
      textContent:
        'What you allowed or blocked, for each site and profile. Reset a site to have it ask again.',
    }),
    list,
    empty,
    message,
  );

  const fail = (error: unknown) => {
    message.textContent = errorText(error);
    message.hidden = false;
  };

  function row(site: SitePermission): HTMLLIElement {
    const name = siteRowName(site, profiles);
    const reset = button('Reset', () => {
      message.hidden = true;
      // The row goes once main answers: keep the keyboard in the list.
      heading.focus();
      api
        .sitePermissionAction({
          type: 'reset',
          profile: site.profile,
          origin: site.origin,
        })
        .catch(fail);
    });
    reset.className = 'quiet small';
    reset.setAttribute('aria-label', `Reset ${name}`);
    return el(
      'li',
      {},
      el(
        'span',
        { className: 'settings-site-permission' },
        el('span', { className: 'settings-site-name', textContent: name }),
        el('span', {
          className: 'settings-site-answers',
          textContent: answerSummary(site.answers),
        }),
      ),
      reset,
    );
  }

  function render(): void {
    if (!state) return;
    // A Reset being pressed stays: redraw only once focus left the list.
    if (list.contains(document.activeElement)) return;
    list.replaceChildren(...state.sites.map(row));
    list.hidden = state.sites.length === 0;
    empty.hidden = state.sites.length > 0;
  }
  list.addEventListener('focusout', (event) => {
    if (!list.contains(event.relatedTarget as Node | null)) render();
  });

  api.onSitePermissions((next) => {
    state = newerState(state, next);
    render();
  });
  api.onBrowserProfiles((next) => {
    profiles = newerState(profiles, next);
    render();
  });
  return {
    show() {
      api.getSitePermissions().then((next) => {
        state = newerState(state, next);
        render();
      }, fail);
      api.getBrowserProfiles().then((next) => {
        profiles = newerState(profiles, next);
        render();
      }, fail);
    },
  };
}
