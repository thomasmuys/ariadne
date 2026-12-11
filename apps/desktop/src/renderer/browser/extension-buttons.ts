import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import type { ExtensionPress } from '../../browser-tabs/extension-channels.ts';
import {
  extensionIconUrl,
  toolbarButtons,
  type BrowserExtensionsState,
  type ExtensionButton,
} from '../../browser-tabs/extensions.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { newerState } from './tab-display.ts';
import { latestAnswer } from '../latest-answer.ts';

export interface ExtensionButtonsOptions {
  /** The group at the right of the address bar the buttons go in. */
  root: HTMLElement;
  api: Pick<
    AriadneBridge,
    | 'getBrowserExtensions'
    | 'onBrowserExtensions'
    | 'getExtensionButtons'
    | 'watchExtensionButtons'
    | 'pressExtensionButton'
  >;
  onError(error: unknown): void;
}

export interface ExtensionButtons {
  /** Shows the buttons of the active tab's profile, for that tab. */
  render(tab: BrowserTab | undefined): void;
}

/** The tab extensions act on: one of the user's own that has a page. */
interface Target {
  profile: string;
  tabId: number;
}

/** Whether any extension runs in `profile`: only then are there buttons to ask for. */
export function runsExtensions(
  state: BrowserExtensionsState | undefined,
  profile: string,
): boolean {
  return (state?.byProfile[profile] ?? []).some((e) => e.on && !e.problem);
}

/** What a button says to screen readers and on hover: its title, and its badge. */
export function buttonName(button: ExtensionButton): string {
  return button.badge ? `${button.title} (${button.badge})` : button.title;
}

/**
 * The buttons of the extensions that run in the active tab's profile, at
 * the right of the address bar, as in other browsers: a click opens the
 * extension's popup under its button, a right-click (or the menu key) its
 * menu. Agents' tabs and tabs without a page show none, since extensions
 * act on the tab the user sees. Buttons are kept and changed in place, so
 * one being pressed or focused stays.
 */
export function createExtensionButtons(
  options: ExtensionButtonsOptions,
): ExtensionButtons {
  const { root, api, onError } = options;
  root.hidden = true;
  let extensions: BrowserExtensionsState | undefined;
  let target: Target | undefined;
  /** The profile whose buttons are followed, and how to stop. */
  let watched: { profile: string; stop: () => void } | undefined;
  /** Each load of the buttons; an older answer is dropped. */
  const loads = latestAnswer();
  let latest: unknown;
  let lastTab: BrowserTab | undefined;

  /**
   * Follows `profile`'s buttons. `again` asks main to follow them anew: a
   * request made before the profile's extensions had loaded found nothing
   * to follow there.
   */
  function follow(profile: string | undefined, again: boolean): void {
    if (watched?.profile === profile && !again) return;
    watched?.stop();
    watched = undefined;
    latest = undefined;
    if (profile === undefined) return;
    watched = {
      profile,
      stop: api.watchExtensionButtons(profile, () => reload()),
    };
  }

  function reload(): void {
    const profile = watched?.profile;
    const asked = loads.ask();
    if (profile === undefined) {
      draw();
      return;
    }
    api.getExtensionButtons(profile).then(
      (state) => {
        if (asked.stale()) return;
        latest = state;
        draw();
      },
      (error: unknown) => {
        if (!asked.stale()) onError(error);
      },
    );
  }

  function draw(): void {
    const buttons =
      target && latest ? toolbarButtons(latest, target.tabId) : [];
    const old = new Map(
      [...root.children].map((child) => [child.getAttribute('data-id'), child]),
    );
    const drawn = buttons.map((button) => {
      const existing = old.get(button.id);
      const element =
        existing instanceof HTMLButtonElement
          ? existing
          : makeButton(button.id, press);
      if (target) update(element, button, target);
      return element;
    });
    for (const [id, element] of old) {
      if (!buttons.some((b) => b.id === id)) element.remove();
    }
    // Moving a button takes it out for a moment, which loses its focus:
    // the row is put back in order only when an extension came or went.
    const inOrder = drawn.every((element, at) => root.children[at] === element);
    if (!inOrder || root.children.length !== drawn.length)
      root.append(...drawn);
    root.hidden = drawn.length === 0;
  }

  function press(
    element: HTMLButtonElement,
    eventType: ExtensionPress['eventType'],
  ): void {
    const id = element.dataset.id;
    if (!target || !id) return;
    const { x, y, width, height } = element.getBoundingClientRect();
    api
      .pressExtensionButton(target.profile, {
        eventType,
        extensionId: id,
        tabId: target.tabId,
        anchorRect: { x, y, width, height },
      })
      .catch(onError);
  }

  /** Follows the tab's profile; `fresh` asks for its buttons again even if it is the same. */
  function render(tab: BrowserTab | undefined, fresh = false): void {
    lastTab = tab;
    target =
      tab && !tab.byAgent && tab.pageId !== undefined
        ? { profile: tab.profile, tabId: tab.pageId }
        : undefined;
    const profile =
      target && runsExtensions(extensions, target.profile)
        ? target.profile
        : undefined;
    const changed = watched?.profile !== profile;
    follow(profile, fresh);
    if (changed || fresh) reload();
    else draw();
  }

  /** Which extensions run changed: the buttons are asked for again. */
  function onExtensions(next: BrowserExtensionsState): void {
    extensions = newerState(extensions, next);
    render(lastTab, true);
  }

  api.onBrowserExtensions(onExtensions);
  api.getBrowserExtensions().then(onExtensions, onError);
  return { render: (tab) => render(tab) };
}

/**
 * A button for extension `id`: its picture (or its name's first letter
 * when it has none) and its badge. A click and a right-click go to `press`.
 */
function makeButton(
  id: string,
  press: (
    element: HTMLButtonElement,
    type: ExtensionPress['eventType'],
  ) => void,
): HTMLButtonElement {
  const element = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'icon square browser-extension',
  });
  element.dataset.id = id;
  const icon = Object.assign(document.createElement('img'), { alt: '' });
  icon.className = 'browser-extension-icon';
  icon.addEventListener('error', () => {
    element.dataset.noIcon = 'true';
  });
  icon.addEventListener('load', () => {
    delete element.dataset.noIcon;
  });
  const letter = document.createElement('span');
  letter.className = 'browser-extension-letter';
  letter.setAttribute('aria-hidden', 'true');
  const badge = document.createElement('span');
  badge.className = 'browser-extension-badge';
  badge.setAttribute('aria-hidden', 'true');
  element.append(icon, letter, badge);
  element.addEventListener('click', () => press(element, 'click'));
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    press(element, 'contextmenu');
  });
  return element;
}

/** Sets a button's picture, words and badge for the tab it acts on. */
function update(
  element: HTMLButtonElement,
  button: ExtensionButton,
  target: Target,
): void {
  const name = buttonName(button);
  element.setAttribute('aria-label', name);
  element.title = name;
  const [icon, letter, badge] = element.children;
  const src = extensionIconUrl(button, target.profile, target.tabId);
  if (icon instanceof HTMLImageElement && icon.getAttribute('src') !== src) {
    icon.src = src;
  }
  if (letter) letter.textContent = button.title.trim().charAt(0).toUpperCase();
  if (badge instanceof HTMLElement) {
    badge.textContent = button.badge;
    badge.hidden = !button.badge;
    badge.style.backgroundColor = button.badgeColor;
    badge.style.color = button.badgeText;
  }
}
