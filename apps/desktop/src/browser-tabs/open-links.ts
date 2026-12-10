import { join } from 'node:path';
import { app, BrowserWindow, shell } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import { isWebUrl } from '../web-links.ts';
import {
  GET_LINK_TARGET_CHANNEL,
  LINK_TARGET_CHANNEL,
  OPEN_WEB_LINK_CHANNEL,
  SET_LINK_TARGET_CHANNEL,
  SHOW_BROWSER_CHANNEL,
} from './channels.ts';
import { isLinkTarget, LinkTargetStore } from './link-target.ts';
import type { WindowTabs } from './window-tabs.ts';

/** Opens a web link from a window's own content where the user chose. */
export type OpenLink = (window: BrowserWindow, url: string) => void;

/**
 * Web links from Ariadne's own content (pages, tasks, mail, chat, Help, PDFs,
 * video players) open in a new tab of the window they were clicked in, or in
 * the system browser when Settings › Browser says so. Sign-ins that must run
 * in the system browser (mail accounts, AI tools) call `shell.openExternal`
 * themselves and never come here.
 */
export function handleOpenLinks(
  windows: AppWindows,
  tabsOf: (window: BrowserWindow) => WindowTabs,
): OpenLink {
  let store: LinkTargetStore | undefined;
  // The data folder is known only once the app is ready.
  const target = () =>
    (store ??= new LinkTargetStore(
      join(app.getPath('userData'), 'browser-links.json'),
    ));

  const openLink: OpenLink = (window, url) => {
    if (!isWebUrl(url)) return;
    if (target().get() === 'system' || window.isDestroyed()) {
      void shell.openExternal(url);
      return;
    }
    try {
      tabsOf(window).act({ type: 'open', text: url });
    } catch {
      // The window holds all the tabs it may: the link still opens.
      void shell.openExternal(url);
      return;
    }
    window.webContents.send(SHOW_BROWSER_CHANNEL);
  };

  windows.handle(OPEN_WEB_LINK_CHANNEL, (event, url) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || typeof url !== 'string' || !isWebUrl(url)) {
      throw new Error('Only web links can be opened');
    }
    openLink(window, url);
  });
  windows.handle(GET_LINK_TARGET_CHANNEL, () => target().get());
  windows.handle(SET_LINK_TARGET_CHANNEL, (_event, value) => {
    if (!isLinkTarget(value)) throw new Error('Not a place to open links');
    try {
      target().set(value);
    } catch (error) {
      // The choice holds until the app quits; only remembering it failed.
      console.warn('Could not save where web links open', error);
    }
    windows.send(LINK_TARGET_CHANNEL, value);
  });
  return openLink;
}
