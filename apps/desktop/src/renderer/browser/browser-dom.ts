import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { pageMessage } from './tab-display.ts';

/** The elements of the browser view. */
export interface BrowserDom {
  strip: HTMLElement;
  newTab: HTMLButtonElement;
  /** Opens the profile menu; named after the profile new tabs open in. */
  profiles: HTMLButtonElement;
  profileMenu: HTMLElement;
  back: HTMLButtonElement;
  forward: HTMLButtonElement;
  reload: HTMLButtonElement;
  address: HTMLInputElement;
  /** Opens the clip panel. */
  clip: HTMLButtonElement;
  bar: HTMLFormElement;
  /** Beside the page area: clipping into a page. */
  clipPanel: HTMLElement;
  /** Where main draws the active tab's page. */
  page: HTMLElement;
  message: HTMLElement;
  messageText: HTMLElement;
  messageAction: HTMLButtonElement;
}

/** Draws the tab row, the address bar and the page area into `root`. */
export function createBrowserDom(root: HTMLElement): BrowserDom {
  const strip = document.createElement('div');
  strip.className = 'browser-tabs';
  strip.setAttribute('role', 'tablist');
  strip.setAttribute('aria-label', 'Tabs');
  const newTab = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
    textContent: 'New tab',
  });
  newTab.title = 'New tab (Ctrl+T)';
  const profiles = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
  });
  const profileMenu = document.createElement('div');
  profileMenu.id = 'browser-profiles';
  profileMenu.className = 'menu browser-profiles';
  const profileGroup = document.createElement('div');
  profileGroup.className = 'browser-profile-group';
  profileGroup.append(profiles, profileMenu);
  const head = document.createElement('div');
  head.className = 'browser-head';
  head.append(strip, newTab, profileGroup);

  const back = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
    textContent: 'Back',
  });
  const forward = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
    textContent: 'Forward',
  });
  const reload = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
    textContent: 'Reload',
  });
  const address = document.createElement('input');
  address.className = 'browser-address';
  address.setAttribute('aria-label', 'Address');
  address.placeholder = 'Type a web address or search';
  address.spellcheck = false;
  address.autocomplete = 'off';
  const clip = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
    textContent: 'Clip',
    title: 'Clip this page into a page',
  });
  const bar = document.createElement('form');
  bar.className = 'browser-bar';
  bar.append(back, forward, reload, address, clip);

  const page = document.createElement('div');
  page.id = 'browser-page';
  page.className = 'browser-page';
  page.setAttribute('role', 'tabpanel');
  const message = document.createElement('p');
  message.className = 'browser-message';
  const messageText = document.createElement('span');
  const messageAction = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: '',
    textContent: '',
  });
  message.append(messageText, messageAction);
  page.append(message);
  const clipPanel = document.createElement('aside');
  clipPanel.id = 'browser-clip';
  clipPanel.className = 'side-panel browser-clip';
  const body = document.createElement('div');
  body.className = 'browser-body';
  body.append(page, clipPanel);
  root.replaceChildren(head, bar, body);
  const dom = { strip, newTab, back, forward, reload, address, clip, bar };
  const parts = { page, clipPanel, message, messageText, messageAction };
  return { ...dom, ...parts, profiles, profileMenu };
}

/** Makes the toolbar's buttons and the page message's button work. */
export function wireToolbar(
  dom: BrowserDom,
  handlers: {
    act(action: BrowserAction): void;
    openTab(): void;
    active(): BrowserTab | undefined;
  },
): void {
  const { act, openTab, active } = handlers;
  /** Acts on the active tab. */
  const onActive = (type: 'back' | 'forward' | 'reload' | 'stop') => {
    const id = active()?.id;
    if (id) act({ type, id });
  };
  dom.newTab.addEventListener('click', openTab);
  dom.back.addEventListener('click', () => onActive('back'));
  dom.forward.addEventListener('click', () => onActive('forward'));
  dom.reload.addEventListener('click', () =>
    onActive(active()?.loading ? 'stop' : 'reload'),
  );
  dom.messageAction.addEventListener('click', () => {
    if (active()) onActive('reload');
    else openTab();
  });
}

/** Enables the toolbar for what the active tab can do. */
export function showToolbar(
  dom: BrowserDom,
  tab: BrowserTab | undefined,
): void {
  dom.back.disabled = !tab?.canGoBack;
  dom.forward.disabled = !tab?.canGoForward;
  dom.reload.disabled = !tab?.url;
  dom.reload.textContent = tab?.loading ? 'Stop' : 'Reload';
}

/** Says what the page area holds when no page shows there. */
export function showMessage(
  dom: BrowserDom,
  tab: BrowserTab | undefined,
): void {
  const shown = pageMessage(tab);
  dom.message.hidden = !shown;
  dom.messageText.textContent = shown?.text ?? '';
  dom.messageAction.hidden = !shown?.action;
  dom.messageAction.textContent =
    shown?.action === 'new-tab' ? 'New tab' : 'Reload';
}
