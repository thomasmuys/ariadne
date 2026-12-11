import {
  desktopCapturer,
  webContents,
  type DesktopCapturerSource,
  type DisplayMediaRequestHandlerHandlerRequest,
  type Streams,
  type WebContents,
} from 'electron';
import type { PermissionRequest } from './permission-prompts.ts';
import type { FoundTab } from './permission-setup.ts';
import { originOf, type ShareSource } from './site-permissions.ts';

/** Screens and windows offered at most; the rest are left out. */
export const MAX_SHARE_SOURCES = 24;
/**
 * The size of each picture on the bar, in pixels: small, since the question
 * goes to the window with every change to its tabs while it shows.
 */
const THUMBNAIL_SIZE = { width: 160, height: 90 };
const JPEG_QUALITY = 60;
/** Longest window title shown; other apps set them. */
const MAX_NAME_LENGTH = 200;

/** Electron's answer to a page's `getDisplayMedia`: what it may see, or nothing. */
export type DisplayCallback = (streams: Streams | null) => void;

/**
 * Sharing a screen or window in a call. A page's `getDisplayMedia` first
 * asks for the `display-capture` permission, which is granted, and Electron
 * then calls the display media handler at once, inside that grant: the
 * handler shows the screens and windows on the tab's bar and shares the one
 * the user picks. `getUserMedia` with a `chromeMediaSource` constraint asks
 * for the same permission but never reaches the handler: it would capture
 * the whole screen without a picker, so its page is stopped.
 */
export class ScreenShare {
  /** The user's tab showing a page; never an agent's. */
  readonly #find: (contents: WebContents) => FoundTab | undefined;
  /** How often the display media handler ran. */
  #displays = 0;
  /** Pages whose screens and windows are being listed: one list at a time. */
  readonly #listing = new WeakSet<WebContents>();

  constructor(find: (contents: WebContents) => FoundTab | undefined) {
    this.#find = find;
  }

  /** Grants a user tab's `display-capture` request, unless it bypasses the picker. */
  grant(contents: WebContents, callback: (granted: boolean) => void): void {
    const before = this.#displays;
    callback(true);
    if (this.#displays !== before) return;
    // Only the old `chromeMediaSource` capture gets here; no site needs it.
    console.warn('Stopped a page that captured the screen without asking');
    contents.forcefullyCrashRenderer();
  }

  /** Electron's display media handler: asks which screen or window to share. */
  display(
    request: DisplayMediaRequestHandlerHandlerRequest,
    callback: DisplayCallback,
  ): void {
    this.#displays++;
    const answer = once(callback);
    const contents = request.frame && webContents.fromFrame(request.frame);
    // Only a click asks; a page can't loop the listing of every window.
    const asks = request.videoRequested && request.userGesture;
    if (!contents || !asks || this.#listing.has(contents)) return answer(null);
    this.#listing.add(contents);
    // A new document while the list is made did not ask for it.
    let moved = false;
    const onNavigate = () => (moved = true);
    contents.on('did-navigate', onNavigate);
    this.#list()
      .then((sources) => {
        if (moved) return answer(null);
        this.#ask(contents, sources, answer);
      })
      .catch((error: unknown) => {
        console.warn('Could not list the screens and windows to share', error);
        answer(null);
      })
      .finally(() => {
        this.#listing.delete(contents);
        if (!contents.isDestroyed()) contents.off('did-navigate', onNavigate);
      });
  }

  async #list(): Promise<DesktopCapturerSource[]> {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: THUMBNAIL_SIZE,
    });
    return sources.slice(0, MAX_SHARE_SOURCES);
  }

  /** Asks on the page's tab, if it is still a user's tab showing a site. */
  #ask(
    contents: WebContents,
    sources: DesktopCapturerSource[],
    answer: DisplayCallback,
  ): void {
    const found = this.#find(contents);
    const origin = found && originOf(contents.getURL());
    if (!found || !origin || sources.length === 0) return answer(null);
    const request: PermissionRequest = {
      origin,
      check: () => [],
      remember: () => undefined,
      share: sources.map(shareSource),
      done(granted, picked) {
        const source = granted && sources.find(({ id }) => id === picked);
        // Sharing a screen is a call, which keeps the tab awake.
        if (source) found.tabs.inCall(found.tab.id);
        answer(source ? { video: source } : null);
      },
    };
    found.tabs.askPermission(found.tab.id, request);
  }
}

/** A screen or window as the bar shows it. */
export function shareSource(source: DesktopCapturerSource): ShareSource {
  const { thumbnail } = source;
  return {
    id: source.id,
    name: source.name.slice(0, MAX_NAME_LENGTH),
    kind: source.id.startsWith('screen:') ? 'screen' : 'window',
    thumbnail: thumbnail.isEmpty()
      ? ''
      : thumbnail.toJPEG(JPEG_QUALITY).toString('base64'),
  };
}

/** `callback`, answered once: a closed tab and the user's answer can both end a request. */
function once(callback: DisplayCallback): DisplayCallback {
  let answered = false;
  return (streams) => {
    if (answered) return;
    answered = true;
    try {
      callback(streams);
    } catch (error) {
      // The page that asked is gone; there is nobody left to answer.
      console.warn('Could not answer a request to share the screen', error);
    }
  };
}
