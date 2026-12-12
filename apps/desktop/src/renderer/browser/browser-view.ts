import type {
  BrowserAction,
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { profileForNewTab } from '../../browser-tabs/profiles.ts';
import type { AriadneBridge } from '../../ipc.ts';
import type { MainViewPlugin } from '../main-view.ts';
import {
  createBrowserDom,
  type BrowserDom,
  showMessage,
  showToolbar,
  wireToolbar,
} from './browser-dom.ts';
import { wireAddressBar, type AddressBar } from './address-bar.ts';
import { createBookmarkStar } from './bookmark-star.ts';
import { createClipPanel, type ClipPanelOptions } from './clip-panel.ts';
import { createDownloadsMenu, type DownloadsMenu } from './downloads-menu.ts';
import { createExtensionButtons } from './extension-buttons.ts';
import { createFindBar } from './find-bar.ts';
import { createNewTabPage, type NewTabPage } from './new-tab-page.ts';
import type { NoticeAction } from '../notice.ts';
import { createPermissionBar } from './permission-bar.ts';
import { createSignInBar } from './sign-in-bar.ts';
import { createSitePermissionsMenu } from './site-permissions-menu.ts';
import { watchPagePlacement } from './page-placement.ts';
import { createProfileMenu, type ProfileMenu } from './profile-menu.ts';
import { createBookmarksMenu, createHistoryMenu } from './site-menus.ts';
import { activeTab, newerState } from './tab-display.ts';
import { createTabStrip } from './tab-strip.ts';

export interface BrowserViewOptions {
  /** The empty `<section>` the view is drawn in. */
  root: HTMLElement;
  api: Pick<
    AriadneBridge,
    | 'getBrowserState'
    | 'onBrowserState'
    | 'browserAction'
    | 'onBrowserFocusAddress'
    | 'onBrowserFind'
    | 'readClip'
    | 'getBrowserProfiles'
    | 'onBrowserProfiles'
    | 'browserProfileAction'
    | 'getDownloads'
    | 'onDownloads'
    | 'downloadAction'
    | 'getSitePermissions'
    | 'onSitePermissions'
    | 'sitePermissionAction'
    | 'getAdBlock'
    | 'onAdBlock'
    | 'adBlockAction'
    | 'getBrowserExtensions'
    | 'onBrowserExtensions'
    | 'getExtensionButtons'
    | 'watchExtensionButtons'
    | 'pressExtensionButton'
    | 'call'
    | 'getHostState'
    | 'onHostEvent'
    | 'onHostState'
  >;
  /** Where clips can go and how to open them. */
  clip: Omit<ClipPanelOptions, 'panel' | 'toggle' | 'api' | 'activeTab'>;
  /** Opens Settings > Browser, where the downloads folder is chosen. */
  openSettings(): void;
  /** Shows a short message in the window's notice bar, with a button (Undo). */
  onNotice(text: string, action?: NoticeAction): void;
  onError(error: unknown): void;
}

export interface BrowserView {
  readonly visible: boolean;
  /** Shows the tabs, opening a first one when there is none. */
  show(): void;
  hide(): void;
}

/**
 * Web tabs with back, forward, reload and an address bar. The pages
 * themselves are drawn by the main process over the page area
 * (`page-placement.ts`).
 */
export function createBrowserView(options: BrowserViewOptions): BrowserView {
  const { root, api, onError } = options;
  let state: BrowserState | undefined;
  let visible = false;
  let shownTab: string | undefined;
  /** A tab was asked for: focus the address once it shows, and ask no more. */
  let awaitingNewTab = false;

  const dom = createBrowserDom(root);
  const { address } = dom;

  const act = (action: BrowserAction) =>
    void api.browserAction(action).catch(onError);
  const sendLayout = watchPagePlacement({
    page: dom.page,
    visible: () => visible,
    send: act,
  });
  const clipPanel = createClipPanel({
    ...options.clip,
    panel: dom.clipPanel,
    toggle: dom.clip,
    api,
    activeTab: () => activeTab(state),
  });
  const findBar = createFindBar({
    root: dom.find,
    act,
    active: () => activeTab(state),
  });
  const tabs = createTabStrip({
    root: dom.strip,
    panelId: dom.page.id,
    select: (id) => act({ type: 'select', id }),
    pick: (id, range) =>
      act({ type: range ? 'select-range' : 'toggle-tab', id }),
    close: (id) => act({ type: 'close', id }),
    move: (id, over, after) => act({ type: 'move', id, over, after }),
    menu: (id, at) =>
      act(at ? { type: 'tab-menu', id, at } : { type: 'tab-menu', id }),
    mute: (id, muted) => act({ type: muted ? 'mute' : 'unmute', id }),
  });

  /** Opens a tab, in `profile` or else the one main picks for new tabs. */
  function openTab(profile?: string): void {
    awaitingNewTab = true;
    act(profile ? { type: 'open', profile } : { type: 'open' });
  }

  const profileMenu = createProfileMenu({
    toggle: dom.profiles,
    panel: dom.profileMenu,
    api,
    openTab,
    onChange: () => render(),
    onError,
  });

  createDownloads(dom, options, () => visible).load();
  const sites = createSites(dom, options, {
    act,
    active: () => activeTab(state),
    profileMenu,
  });

  wireToolbar(dom, {
    act,
    openTab: () => openTab(),
    active: () => activeTab(state),
  });
  function render(): void {
    profileMenu.render(profileForNewTab(activeTab(state)?.profile));
    if (!state) return;
    tabs.render(state, profileMenu.badge);
    const tab = activeTab(state);
    const otherTab = tab?.id !== shownTab;
    sites.addressBar.render(tab, otherTab);
    if (otherTab) {
      shownTab = tab?.id;
      if (tab && awaitingNewTab && visible) address.focus();
      awaitingNewTab = false;
    }
    showToolbar(dom, tab);
    sites.render(tab, state, visible);
    findBar.render(tab);
    showMessage(dom, tab);
    clipPanel.render();
    sendLayout();
  }

  api.onBrowserState((next) => {
    state = newerState(state, next);
    render();
  });
  followKeys(api, { findBar, address, visible: () => visible });
  return {
    get visible() {
      return visible;
    },
    show() {
      if (visible) return;
      visible = true;
      root.hidden = false;
      profileMenu.load();
      void api
        .getBrowserState()
        .then((next) => {
          state = newerState(state, next);
          // A tab asked for by an earlier show may still be on its way.
          if (visible && state.tabs.length === 0 && !awaitingNewTab) {
            openTab();
          }
          render();
        })
        .catch(onError);
      sendLayout();
    },
    hide() {
      if (!visible) return;
      visible = false;
      findBar.close(false);
      sites.newTab.render(undefined, [], false);
      root.hidden = true;
      sendLayout();
    },
  };
}

/** Ctrl+F and Ctrl+L, which main reads, open the find bar and select the address. */
function followKeys(
  api: BrowserViewOptions['api'],
  view: {
    findBar: { show(): void };
    address: HTMLInputElement;
    visible(): boolean;
  },
): void {
  api.onBrowserFind(() => {
    if (view.visible()) view.findBar.show();
  });
  api.onBrowserFocusAddress(() => {
    if (!view.visible()) return;
    view.address.focus();
    view.address.select();
  });
}

/** The downloads button and list in the address bar. */
function createDownloads(
  dom: BrowserDom,
  options: BrowserViewOptions,
  visible: () => boolean,
): DownloadsMenu {
  return createDownloadsMenu({
    toggle: dom.downloads,
    panel: dom.downloadMenu,
    api: options.api,
    openSettings: options.openSettings,
    // Said only where the user browses: other views are busy with other things.
    onFinished: (text) => {
      if (visible()) options.onNotice(text);
    },
    onError: options.onError,
  });
}

/** What a new tab shows: top sites, bookmarks and tabs closed lately. */
function createNewTab(
  dom: BrowserDom,
  options: BrowserViewOptions,
  view: {
    act(action: BrowserAction): void;
    active(): BrowserTab | undefined;
  },
): NewTabPage {
  return createNewTabPage({
    page: dom.page,
    api: options.api,
    open: (url, inNewTab) => {
      const id = view.active()?.id;
      view.act(
        id && !inNewTab
          ? { type: 'navigate', id, text: url }
          : { type: 'open', text: url },
      );
    },
    reopen: (closed) => {
      const id = view.active()?.id;
      view.act(
        id ? { type: 'reopen', closed, id } : { type: 'reopen', closed },
      );
    },
    openBookmarks: () => dom.bookmarks.click(),
    focusAddress: () => dom.address.focus(),
    onNotice: options.onNotice,
    onError: options.onError,
  });
}

/**
 * The address bar with its suggestions, the star after it, the History
 * and Bookmarks lists, which open a site in the active tab, and the site's
 * permissions: the Site menu, the bar where a page asks, and the bar where
 * a site asks to sign in, and the buttons of the profile's extensions.
 * Returns the parts that follow the tab.
 */
function createSites(
  dom: BrowserDom,
  options: BrowserViewOptions,
  view: {
    act(action: BrowserAction): void;
    active(): BrowserTab | undefined;
    profileMenu: ProfileMenu;
  },
): {
  addressBar: AddressBar;
  /** What a new tab shows. */
  newTab: NewTabPage;
  /**
   * Follows the active tab: the star, the extensions' buttons, the Site
   * menu, the page's question, a site's request to sign in, and the new
   * tab page while the browser is `visible`.
   */
  render(
    tab: BrowserTab | undefined,
    state: BrowserState,
    visible: boolean,
  ): void;
} {
  const { api, onError } = options;
  const newTab = createNewTab(dom, options, view);
  const addressBar = wireAddressBar(dom, {
    act: view.act,
    active: view.active,
    // Bookmarks, then pages visited in the active tab's profile.
    suggest: (query) =>
      api.call('browserHistory.suggest', {
        query,
        profile: profileForNewTab(view.active()?.profile),
      }),
  });
  const open = (url: string) => {
    const id = view.active()?.id;
    view.act(
      id ? { type: 'navigate', id, text: url } : { type: 'open', text: url },
    );
  };
  const star = createBookmarkStar({
    element: dom.star,
    api,
    active: view.active,
    onError,
  });
  createHistoryMenu({
    toggle: dom.history,
    panel: dom.historyMenu,
    api,
    open,
    profile: () => {
      const id = profileForNewTab(view.active()?.profile);
      return { id, name: view.profileMenu.badge({ profile: id }) };
    },
    onNotice: options.onNotice,
    onError,
  });
  createBookmarksMenu({
    toggle: dom.bookmarks,
    panel: dom.bookmarkMenu,
    api,
    open,
    onChange: () => {
      star.reload();
      newTab.reload();
    },
    onError,
  });
  const extensions = createExtensionButtons({
    root: dom.extensions,
    api,
    onError,
  });
  const permissionBar = createPermissionBar({
    root: dom.permission,
    act: view.act,
    afterAnswer: () => dom.address.focus(),
  });
  const signInBar = createSignInBar({
    root: dom.signIn,
    act: view.act,
    afterAnswer: () => dom.address.focus(),
    // A page being opened may take the keyboard from the address it was
    // sent from; nothing else takes it from a field being typed in.
    mayFocus: (prompt) =>
      document.activeElement === document.body ||
      (prompt.opening && document.activeElement === dom.address),
  });
  const siteMenu = createSitePermissionsMenu({
    toggle: dom.site,
    panel: dom.siteMenu,
    api,
    active: view.active,
    reload: () => {
      const tab = view.active();
      if (tab) view.act({ type: 'reload', id: tab.id });
    },
    onError,
  });
  return {
    addressBar,
    newTab,
    render(tab, state, visible) {
      star.render();
      extensions.render(tab);
      permissionBar.render(tab);
      signInBar.render(tab, state.tabs);
      siteMenu.render(tab);
      newTab.render(tab, state.closed ?? [], visible);
    },
  };
}

/** Web tabs in the page's place; the page stays open behind. */
export const browserView: MainViewPlugin = {
  spec: {
    name: 'browser',
    label: 'Browser',
    icon: 'browser',
    title: 'Browse the web in tabs inside Ariadne',
    region: 'Browser',
    needsHost: false,
  },
  mount: (root, shell) =>
    createBrowserView({
      root,
      api: shell.api,
      clip: {
        pages: () => shell.pages,
        currentPage: () => shell.current?.id,
        project: () => shell.selectedProject,
        onPageCreated: () => shell.run(shell.refresh()),
        openPage: (id) => shell.leaveForPage(id),
      },
      openSettings: () => shell.commands.run('settings.browser'),
      onNotice: shell.showNotice,
      onError: shell.showError,
    }),
};
