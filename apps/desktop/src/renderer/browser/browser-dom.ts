import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { shortcutLabel } from '../../browser-tabs/shortcuts.ts';
import { iconButton, setIcon } from '../icons.ts';
import { pageMessage, type MessageAction } from './tab-display.ts';

const mac = navigator.platform.startsWith('Mac');
const KEYS = {
  back: shortcutLabel('back', mac),
  forward: shortcutLabel('forward', mac),
  reload: shortcutLabel('reload', mac),
  newTab: shortcutLabel('new-tab', mac),
  zoomReset: shortcutLabel('zoom-reset', mac),
};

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
  /** Opens what the active tab's site may use (camera, notifications…). */
  site: HTMLButtonElement;
  siteMenu: HTMLElement;
  address: HTMLInputElement;
  /** Under the address: bookmarks and visited pages that match what was typed. */
  suggestions: HTMLUListElement;
  /** Bookmarks the page, or takes its bookmark off. */
  star: HTMLButtonElement;
  /** Open the History and Bookmarks lists. */
  history: HTMLButtonElement;
  historyMenu: HTMLElement;
  bookmarks: HTMLButtonElement;
  bookmarkMenu: HTMLElement;
  /** Shows the page's zoom when it isn't 100%; resets it. */
  zoom: HTMLButtonElement;
  /** The buttons of the extensions running in the active tab's profile. */
  extensions: HTMLElement;
  /** Opens the clip panel. */
  clip: HTMLButtonElement;
  /** Opens the downloads list; shows progress while files come in. */
  downloads: HTMLButtonElement;
  downloadMenu: HTMLElement;
  bar: HTMLFormElement;
  /** Under the address bar: the find bar, hidden until Ctrl+F. */
  find: HTMLElement;
  /** Under the address bar: a page's question to use the camera or other things. */
  permission: HTMLElement;
  /** Beside the page area: clipping into a page. */
  clipPanel: HTMLElement;
  /** Where main draws the active tab's page. */
  page: HTMLElement;
  message: HTMLElement;
  messageTitle: HTMLElement;
  messageText: HTMLElement;
  messageDetail: HTMLElement;
  messageAction: HTMLButtonElement;
  /** Under the address bar: a site's request for a user name and password. */
  signIn: HTMLFormElement;
}

/** Draws the tab row, the address bar and the page area into `root`. */
export function createBrowserDom(root: HTMLElement): BrowserDom {
  const strip = labelledGroup('browser-tabs', 'Tabs', 'tablist');
  const newTab = iconButton('plus', 'New tab', KEYS.newTab);
  const profiles = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small with-icon',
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

  const back = iconButton('back', 'Back', KEYS.back);
  const forward = iconButton('forward', 'Forward', KEYS.forward);
  const reload = iconButton('reload', 'Reload', KEYS.reload);
  const address = document.createElement('input');
  address.className = 'field browser-address';
  address.setAttribute('aria-label', 'Address');
  address.placeholder = 'Type a web address or search';
  address.spellcheck = false;
  address.autocomplete = 'off';
  const suggestions = document.createElement('ul');
  suggestions.id = 'browser-suggestions';
  suggestions.className = 'menu browser-suggestions';
  const addressBox = document.createElement('div');
  addressBox.className = 'browser-address-box';
  addressBox.append(address, suggestions);
  const star = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'star',
  });
  const zoom = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small browser-zoom',
    hidden: true,
  });
  const extensions = labelledGroup('browser-extensions', 'Extensions');
  const clip = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
    textContent: 'Clip',
    title: 'Clip this page into a page',
  });
  const downloads = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
  });
  const downloadMenu = document.createElement('div');
  downloadMenu.id = 'browser-downloads';
  downloadMenu.className = 'menu browser-downloads';
  const downloadGroup = document.createElement('div');
  downloadGroup.className = 'browser-download-group';
  downloadGroup.append(downloads, downloadMenu);
  const sites = {
    site: siteGroup('Site', 'browser-site-permissions'),
    history: siteGroup('History', 'browser-history'),
    bookmarks: siteGroup('Bookmarks', 'browser-bookmarks'),
  };
  sites.site.menu.classList.add('browser-permissions');
  const bar = document.createElement('form');
  bar.className = 'browser-bar';
  bar.append(back, forward, reload, sites.site.group, addressBox);
  bar.append(star, zoom, extensions, clip);
  bar.append(downloadGroup, sites.history.group, sites.bookmarks.group);
  const find = document.createElement('div');
  find.className = 'browser-find';
  find.hidden = true;
  const permission = document.createElement('div');
  permission.className = 'browser-permission';
  permission.hidden = true;
  const signIn = document.createElement('form');
  signIn.className = 'browser-sign-in';
  signIn.hidden = true;

  const page = document.createElement('div');
  page.id = 'browser-page';
  page.className = 'browser-page';
  page.setAttribute('role', 'tabpanel');
  const { message, messageTitle, messageText, messageDetail, messageAction } =
    createMessage();
  page.append(message);
  const clipPanel = document.createElement('aside');
  clipPanel.id = 'browser-clip';
  clipPanel.className = 'side-panel browser-clip';
  const body = document.createElement('div');
  body.className = 'browser-body';
  body.append(page, clipPanel);
  root.replaceChildren(head, bar, permission, signIn, find, body);
  const dom = { strip, newTab, back, forward, reload, address, clip, bar };
  const tools = { zoom, find, permission, signIn, downloads, downloadMenu };
  const added = { extensions };
  const marks = { suggestions, star, site: sites.site.toggle };
  const parts = { page, clipPanel, message, messageText, messageAction };
  const words = { messageTitle, messageDetail };
  const lists = {
    history: sites.history.toggle,
    historyMenu: sites.history.menu,
    bookmarks: sites.bookmarks.toggle,
    bookmarkMenu: sites.bookmarks.menu,
    siteMenu: sites.site.menu,
  };
  const profile = { profiles, profileMenu };
  return {
    ...dom,
    ...parts,
    ...words,
    ...tools,
    ...marks,
    ...lists,
    ...profile,
    ...added,
  };
}

/** A `div` with a role (a group by default) and the name screen readers say. */
function labelledGroup(className: string, name: string, role = 'group') {
  const group = document.createElement('div');
  group.className = className;
  group.setAttribute('role', role);
  group.setAttribute('aria-label', name);
  return group;
}

/** What the page area says when no page shows there, with its one button. */
function createMessage() {
  const message = document.createElement('div');
  message.className = 'browser-message';
  const messageTitle = document.createElement('h2');
  messageTitle.className = 'browser-message-title';
  const messageText = document.createElement('p');
  const messageDetail = document.createElement('p');
  messageDetail.className = 'browser-message-detail';
  const messageAction = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: '',
    textContent: '',
  });
  message.append(messageTitle, messageText, messageDetail, messageAction);
  return { message, messageTitle, messageText, messageDetail, messageAction };
}

/** A button in the address bar and the popover it opens below it. */
function siteGroup(text: string, id: string) {
  const toggle = Object.assign(document.createElement('button'), {
    type: 'button' as const,
    className: 'quiet small',
    textContent: text,
  });
  const menu = document.createElement('div');
  menu.id = id;
  menu.className = 'menu browser-sites';
  const group = document.createElement('div');
  group.className = 'browser-site-group';
  group.append(toggle, menu);
  return { toggle, menu, group };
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
  dom.zoom.addEventListener('click', () => {
    const id = active()?.id;
    if (!id) return;
    act({ type: 'zoom', id, change: 'reset' });
    // The button hides at 100%: keep the keyboard in the bar.
    dom.address.focus();
  });
  dom.messageAction.addEventListener('click', () => {
    const tab = active();
    const action = pageMessage(tab)?.action;
    if (!tab || action === 'new-tab') openTab();
    else if (action === 'close-tab') act({ type: 'close', id: tab.id });
    else if (action === 'back') onActive('back');
    else onActive('reload');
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
  if (tab?.loading) setIcon(dom.reload, 'stop', 'Stop');
  else setIcon(dom.reload, 'reload', 'Reload', KEYS.reload);
  const zoom = tab?.url && !tab.error ? tab.zoom : 100;
  dom.zoom.hidden = zoom === 100;
  dom.zoom.textContent = `${zoom}%`;
  dom.zoom.setAttribute('aria-label', `Zoom ${zoom}%, reset to 100%`);
  dom.zoom.title = `Reset zoom to 100% (${KEYS.zoomReset})`;
}

/** Says what the page area holds when no page shows there. */
export function showMessage(
  dom: BrowserDom,
  tab: BrowserTab | undefined,
): void {
  const shown = pageMessage(tab);
  dom.message.hidden = !shown;
  dom.message.classList.toggle('warning', !!shown?.title);
  dom.messageTitle.hidden = !shown?.title;
  dom.messageTitle.textContent = shown?.title ?? '';
  dom.messageText.textContent = shown?.text ?? '';
  dom.messageDetail.hidden = !shown?.detail;
  dom.messageDetail.textContent = shown?.detail ?? '';
  dom.messageAction.hidden = !shown?.action;
  dom.messageAction.textContent = shown?.action
    ? ACTION_LABELS[shown.action]
    : '';
}

const ACTION_LABELS: Record<MessageAction, string> = {
  'new-tab': 'New tab',
  reload: 'Reload',
  back: 'Back',
  'close-tab': 'Close tab',
};
