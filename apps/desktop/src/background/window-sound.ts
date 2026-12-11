import { webContents, type BrowserWindow, type WebContents } from 'electron';

/** Whether a window's page, one of its web tabs or a frame in it plays sound. */
export function playsSound(window: BrowserWindow): boolean {
  if (window.isDestroyed()) return false;
  return webContents
    .getAllWebContents()
    .some(
      (contents) =>
        !contents.isDestroyed() &&
        contents.isCurrentlyAudible() &&
        ownedBy(contents, window),
    );
}

function ownedBy(contents: WebContents, window: BrowserWindow): boolean {
  if (contents === window.webContents) return true;
  if (contents.hostWebContents === window.webContents) return true;
  // A web tab is a view in the window's own content view.
  return window.contentView.children.some(
    (view) => 'webContents' in view && view.webContents === contents,
  );
}
