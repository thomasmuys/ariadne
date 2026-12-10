import type {
  BrowserAction,
  BrowserState,
} from '../../browser-tabs/browser-state.ts';
import { profileForNewTab } from '../../browser-tabs/profiles.ts';
import type { AriadneBridge } from '../../ipc.ts';
import type { MainViewPlugin } from '../main-view.ts';
import {
  createBrowserDom,
  showMessage,
  showToolbar,
  wireToolbar,
} from './browser-dom.ts';
import { createClipPanel, type ClipPanelOptions } from './clip-panel.ts';
import { watchPagePlacement } from './page-placement.ts';
import { createProfileMenu } from './profile-menu.ts';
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
    | 'readClip'
    | 'getBrowserProfiles'
    | 'onBrowserProfiles'
    | 'browserProfileAction'
    | 'call'
  >;
  /** Where clips can go and how to open them. */
  clip: Omit<ClipPanelOptions, 'panel' | 'toggle' | 'api' | 'activeTab'>;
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
  /** The address was typed in and not yet sent: pushes must not replace it. */
  let editing = false;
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
  const tabs = createTabStrip({
    root: dom.strip,
    panelId: dom.page.id,
    select: (id) => act({ type: 'select', id }),
    close: (id) => act({ type: 'close', id }),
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

  wireToolbar(dom, {
    act,
    openTab: () => openTab(),
    active: () => activeTab(state),
  });
  address.addEventListener('input', () => (editing = true));
  address.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !editing) return;
    editing = false;
    address.value = activeTab(state)?.url ?? '';
    address.select();
  });
  dom.bar.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = address.value.trim();
    if (!text) return;
    editing = false;
    const id = state?.activeId;
    act(id ? { type: 'navigate', id, text } : { type: 'open', text });
  });

  function render(): void {
    profileMenu.render(profileForNewTab(activeTab(state)?.profile));
    if (!state) return;
    tabs.render(state, profileMenu.badge);
    const tab = activeTab(state);
    address.disabled = !tab;
    if (tab?.id !== shownTab) {
      shownTab = tab?.id;
      editing = false;
      if (tab && awaitingNewTab && visible) address.focus();
      awaitingNewTab = false;
    }
    if (!editing) address.value = tab?.url ?? '';
    showToolbar(dom, tab);
    showMessage(dom, tab);
    clipPanel.render();
    sendLayout();
  }

  api.onBrowserState((next) => {
    state = newerState(state, next);
    render();
  });
  api.onBrowserFocusAddress(() => {
    if (!visible) return;
    address.focus();
    address.select();
  });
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
      root.hidden = true;
      sendLayout();
    },
  };
}

/** Web tabs in the page's place; the page stays open behind. */
export const browserView: MainViewPlugin = {
  spec: {
    name: 'browser',
    label: 'Browser',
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
      onError: shell.showError,
    }),
};
