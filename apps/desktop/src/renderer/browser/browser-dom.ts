import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import { pageMessage } from './tab-display.ts';

/** The elements of the browser view. */
export interface BrowserDom {
  strip: HTMLElement;
  newTab: HTMLButtonElement;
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
  const head = document.createElement('div');
  head.className = 'browser-head';
  head.append(strip, newTab);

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
  return { ...dom, page, clipPanel, message, messageText, messageAction };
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
