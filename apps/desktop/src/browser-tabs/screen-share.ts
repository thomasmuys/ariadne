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
export const MAX_SHARE_SOURCES = 40;
/** The size of each picture on the bar, in pixels. */
const THUMBNAIL_SIZE = { width: 240, height: 135 };
const JPEG_QUALITY = 70;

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
    if (!contents || !request.videoRequested) return answer(null);
    this.#ask(contents, answer).catch((error: unknown) => {
      console.warn('Could not list the screens and windows to share', error);
      answer(null);
    });
  }

  async #ask(contents: WebContents, answer: DisplayCallback): Promise<void> {
    const origin = this.#siteOf(contents);
    if (!origin) return answer(null);
    const sources = (
      await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: THUMBNAIL_SIZE,
      })
    ).slice(0, MAX_SHARE_SOURCES);
    // The tab may have closed or left the site while the list was made.
    const found = this.#siteOf(contents) === origin && this.#find(contents);
    if (!found || sources.length === 0) return answer(null);
    const request: PermissionRequest = {
      origin,
      check: () => [],
      remember: () => undefined,
      share: sources.map(shareSource),
      done(granted, picked) {
        const source = granted && sources.find(({ id }) => id === picked);
        answer(source ? { video: source } : null);
      },
    };
    found.tabs.askPermission(found.tab.id, request);
  }

  /** The site a user tab shows, which is asked as for its frames too. */
  #siteOf(contents: WebContents): string | undefined {
    return this.#find(contents) ? originOf(contents.getURL()) : undefined;
  }
}

/** A screen or window as the bar shows it. */
export function shareSource(source: DesktopCapturerSource): ShareSource {
  const { thumbnail } = source;
  return {
    id: source.id,
    name: source.name,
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
