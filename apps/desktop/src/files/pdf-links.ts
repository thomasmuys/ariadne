import {
  FILE_URL_SCHEME,
  outsideLink,
  type OutsideLink,
} from '@ariadne/contracts';
import { shell, type WebContents, type WebFrameMain } from 'electron';
import { PDF_LINK_CHANNEL } from './channels.ts';

/*
 * A PDF in a page shows in Chromium's own viewer, an extension frame inside
 * the `ariadne-file:` frame. A click on one of its web or mailto links asks
 * Chromium to load the link in the whole window, as the extension would in
 * a browser tab. That load comes from the browser side, so it starts with
 * no frame behind it, unlike every navigation the app's page or a frame in
 * it starts. The window never navigates; such a load is opened where it
 * belongs instead. Links within the PDF scroll inside the viewer and never
 * reach here.
 *
 * "No frame behind it" is not proof the PDF sent it (a link dropped on the
 * window would look the same), so only web and filtered mailto links open,
 * only while a stored PDF is shown, and at most one a second. PDF scripts
 * and the actions a PDF runs on opening (`/OpenAction`, `/AA`) open nothing
 * in Electron 45; the pace limit holds if a later one lets them through.
 */

/** Fewest milliseconds between two links opened from one window. */
const PDF_LINK_PACE_MS = 1000;

/** Chromium's PDF viewer extension, the same id in every Chromium. */
const PDF_VIEWER_ORIGIN = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai';

/** A frame in a window, as far as telling a PDF viewer goes. */
export interface FrameSeen {
  origin: string;
  /** The URL of the frame it sits in, if any. */
  parentUrl: string | undefined;
}

/** A navigation of a window's own page, as Electron reports it. */
export interface WindowNavigation {
  url: string;
  isMainFrame: boolean;
  /** Whether a frame (the app's page or one inside it) started it. */
  fromFrame: boolean;
  /** Every frame in the window at the time. */
  frames: readonly FrameSeen[];
}

/** Whether one of `frames` is the PDF viewer showing a stored file. */
function showsStoredPdf(frames: readonly FrameSeen[]): boolean {
  return frames.some(
    (frame) =>
      frame.origin === PDF_VIEWER_ORIGIN &&
      frame.parentUrl?.startsWith(`${FILE_URL_SCHEME}:`) === true,
  );
}

/**
 * The link to open for a navigation of a window's page, when it is a click
 * on a web or mailto link in a PDF the window shows; undefined for any
 * other navigation, which stays blocked.
 */
export function pdfLinkTarget(
  navigation: WindowNavigation,
): OutsideLink | undefined {
  if (!navigation.isMainFrame || navigation.fromFrame) return undefined;
  if (!showsStoredPdf(navigation.frames)) return undefined;
  return outsideLink(navigation.url);
}

/** The window's frames; one that goes away meanwhile is left out. */
function framesOf(contents: WebContents): FrameSeen[] {
  const seen: FrameSeen[] = [];
  let frames: WebFrameMain[];
  try {
    frames = contents.mainFrame.framesInSubtree;
  } catch {
    return seen; // The page is gone: nothing in it shows a PDF.
  }
  for (const frame of frames) {
    try {
      seen.push({ origin: frame.origin, parentUrl: frame.parent?.url });
    } catch {
      // Disposed while listed: it shows nothing any more.
    }
  }
  return seen;
}

/**
 * Opens links clicked in a PDF that `contents` (a main window's page)
 * shows: a web link in one of the window's browser tabs, through the page,
 * and a mailto link in the computer's mail app. The window's own
 * `will-navigate` handler keeps the page itself where it is.
 */
export function openPdfLinks(
  contents: WebContents,
  now: () => number = Date.now,
): void {
  let lastOpened = -Infinity;
  contents.on('will-navigate', (event) => {
    const link = pdfLinkTarget({
      url: event.url,
      isMainFrame: event.isMainFrame,
      fromFrame: !!event.initiator,
      frames: framesOf(contents),
    });
    if (!link) return;
    event.preventDefault();
    if (now() - lastOpened < PDF_LINK_PACE_MS) return;
    lastOpened = now();
    if (link.kind === 'web') contents.send(PDF_LINK_CHANNEL, link.url);
    else void shell.openExternal(link.url);
  });
}
