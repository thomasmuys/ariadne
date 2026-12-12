import { app, type BrowserWindow } from 'electron';
import { onlyBackground } from '../background/start-mode.ts';
import { isWebUrl } from '../web-links.ts';
import { MAX_ADDRESS_LENGTH } from './browser-state.ts';
import { SHOW_BROWSER_CHANNEL } from './channels.ts';
import { profileForNewTab } from './profiles.ts';
import type { WindowTabs } from './window-tabs.ts';

/**
 * Most links one launch opens. Windows starts the browser once per link, so
 * a launch with more is not a user clicking links.
 */
export const MAX_LAUNCH_LINKS = 20;

/**
 * The web links in a launch's command line: what Windows passes when Ariadne
 * is the default browser (`ariadne.exe -- "https://…"`, see
 * `installer/installer.nsh`). Switches and anything else are skipped; the
 * links come back as URLs, so the address bar never reads one as a search.
 */
export function linksFromArgs(args: readonly string[]): string[] {
  const links: string[] = [];
  for (const arg of args) {
    if (links.length === MAX_LAUNCH_LINKS) break;
    // A cheap test first: a command line can hold anything.
    if (!/^https?:\/\//i.test(arg) || arg.length > MAX_ADDRESS_LENGTH) {
      continue;
    }
    if (isWebUrl(arg)) links.push(new URL(arg).href);
  }
  return links;
}

/** What opening links from other apps needs of the app's windows. */
export interface OutsideLinkWindows {
  focusedOrFirst(): BrowserWindow | undefined;
  create(): BrowserWindow;
}

/**
 * Opens links from other apps (Ariadne as the default browser) in new tabs
 * of the focused window, or a new window when none is open, then shows its
 * browser and brings the window forward. Each opens in the profile a site
 * rule names (`profileForLink`), or else the profile used last: the one
 * the window's active tab was in before these links opened, so a ruled
 * link doesn't move the ones after it. Unlike links from Ariadne's own
 * content, these never go to the system browser: when Ariadne is the
 * default, that would start Ariadne again with the same link, for ever.
 */
export function outsideLinkOpener(
  windows: OutsideLinkWindows,
  tabsOf: (window: BrowserWindow) => WindowTabs,
  profiles: () => { profileForLink(link: string): string | undefined },
): (links: readonly string[]) => void {
  return (links) => {
    if (links.length === 0) return;
    const window = windows.focusedOrFirst() ?? windows.create();
    const tabs = tabsOf(window);
    const { tabs: open, activeId } = tabs.state();
    const lastUsed = profileForNewTab(
      open.find((tab) => tab.id === activeId)?.profile,
    );
    let opened = false;
    for (const link of links) {
      try {
        const profile = profiles().profileForLink(link) ?? lastUsed;
        tabs.act({ type: 'open', text: link, profile });
        opened = true;
      } catch (error) {
        // The window holds all the tabs it may; the rest wait for a click.
        console.warn('Could not open a link from another app', error);
        break;
      }
    }
    if (opened) showBrowser(window);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
}

/**
 * Asks the window to show its browser, once its page can hear it: a window
 * made for the link is still loading, and a message sent before its page
 * listens is lost. A page that fails to load drops the ask with it.
 */
function showBrowser(window: BrowserWindow): void {
  const contents = window.webContents;
  if (!contents.isLoadingMainFrame() && contents.getURL() !== '') {
    contents.send(SHOW_BROWSER_CHANNEL);
    return;
  }
  const send = () => {
    contents.off('did-fail-load', drop);
    if (!contents.isDestroyed()) contents.send(SHOW_BROWSER_CHANNEL);
  };
  const drop = (
    ...[, , , , mainFrame]: [unknown, number, string, string, boolean]
  ) => {
    if (!mainFrame) return;
    contents.off('did-finish-load', send);
    contents.off('did-fail-load', drop);
  };
  contents.once('did-finish-load', send);
  contents.on('did-fail-load', drop);
}

/**
 * Opens the links a launch carries: the first one's command line once the
 * first window is made, a second launch's (Windows starts Ariadne again for
 * each link; the single-instance lock hands its command line here), and
 * macOS's `open-url`. A second launch without links only brings the app
 * forward. Call before the app is ready: macOS sends `open-url` for the link
 * that started the app before then. Returns what to call once the first
 * window is made.
 */
export function handleLaunchLinks(options: {
  /** Brings the first window forward; false when there is none. */
  focus: () => boolean;
  create: () => unknown;
  open: (links: readonly string[]) => void;
}): () => void {
  const early: string[] = [];
  let started = false;
  app.on('second-instance', (_event, argv) => {
    const links = linksFromArgs(argv);
    // Windows starting Ariadne at sign-in while it already runs.
    if (links.length === 0 && onlyBackground(argv)) return;
    if (links.length > 0 && started) {
      options.open(links);
      return;
    }
    early.push(...links);
    if (!options.focus() && app.isReady()) options.create();
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    const links = linksFromArgs([url]);
    if (started) options.open(links);
    else early.push(...links);
  });
  return () => {
    started = true;
    options.open(
      [...linksFromArgs(process.argv.slice(1)), ...early.splice(0)].slice(
        0,
        MAX_LAUNCH_LINKS,
      ),
    );
  };
}
