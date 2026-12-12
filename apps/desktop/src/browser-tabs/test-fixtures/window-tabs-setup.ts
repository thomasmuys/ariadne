import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';
import { vi } from 'vitest';
import type { BrowserState } from '../browser-state.ts';
import { AGENT_PROFILE_ID } from '../profiles.ts';
import type { SessionStore } from '../tab-session.ts';
import { MutedSites } from '../muted-sites.ts';
import { WindowTabs } from '../window-tabs.ts';
import { ZoomStore } from '../zoom.ts';
import { asView, FakeContents, FakeView } from './fake-page.ts';

export const mac = process.platform === 'darwin';
/** Where the page area is in the test window. */
export const BOUNDS = { x: 240, y: 80, width: 800, height: 600 };

/** One window's tabs over fake views, with what they told the window. */
export function setUp(
  agentProfile: () => string = () => AGENT_PROFILE_ID,
  session?: SessionStore,
  mutedSites = new MutedSites(),
) {
  const views: FakeView[] = [];
  const windowContents = new FakeContents();
  const children = new Set<FakeView>();
  const window = {
    webContents: windowContents,
    isDestroyed: () => false,
    contentView: {
      addChildView: (view: FakeView) => children.add(view),
      removeChildView: (view: FakeView) => children.delete(view),
    },
  };
  let state: BrowserState | undefined;
  let time = 0;
  const focusAddress = vi.fn();
  const openFind = vi.fn();
  const stepWindow = vi.fn();
  const pages: [string, string, boolean][] = [];
  const zoom = new ZoomStore({ saved: undefined, save: vi.fn() });
  const menus: {
    template: MenuItemConstructorOptions[];
    at: { x: number; y: number } | undefined;
  }[] = [];
  const copied: string[] = [];
  const savePdf = vi.fn();
  const tabs = new WindowTabs({
    // The fakes stand in for the few parts of Electron's types used here.
    window: window as unknown as BrowserWindow,
    createView: (profile, byAgent) => {
      const view = new FakeView(profile, byAgent);
      views.push(view);
      return asView(view);
    },
    send: (next) => (state = next),
    focusAddress,
    openFind,
    stepWindow,
    showMenu: (template, at) => menus.push({ template, at }),
    copyText: (text) => copied.push(text),
    savePdf,
    zoom,
    mutedSites,
    onPage: (tab, navigated) => pages.push([tab.url, tab.title, navigated]),
    now: () => time,
    agentProfile,
    ...(session ? { session } : {}),
  });
  const key = (target: FakeContents, k: string, mods: object = {}) => {
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    target.emit('before-input-event', event, {
      type: 'keyDown',
      key: k,
      control: false,
      meta: false,
      alt: false,
      shift: false,
      ...mods,
    });
    return event.prevented;
  };
  return {
    tabs,
    views,
    children,
    windowContents,
    focusAddress,
    openFind,
    stepWindow,
    zoom,
    pages,
    menus,
    copied,
    savePdf,
    state: () => state!,
    tick: (ms: number) => (time += ms),
    key,
    command: mac ? { meta: true } : { control: true },
  };
}
