import {
  session,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron';
import { WEB_EMBED_PARTITION, webUrl } from '@ariadne/contracts';
import {
  lockPreferences,
  plainUserAgent,
  refuseBluetooth,
  refuseDevices,
} from './session-locks.ts';

/*
 * Web embeds show live web pages inside the app's pages, each in a
 * `<webview>`: a top-level page of its own, in a session of its own that
 * holds none of the user's sign-ins from the browser profiles. So
 * X-Frame-Options, which guards a framed page against the site around it,
 * has nothing to guard here, and the pages show. They stay web pages: no
 * other schemes, no new windows, no downloads, no devices, and WebRTC only
 * on the public network interface.
 */

/** Permissions embedded pages get; everything else is refused. */
const ALLOWED_PERMISSIONS = new Set(['fullscreen']);

/** Whether a web embed's view, or a frame in it, may go to `url`. */
export function embedMayNavigate(url: string, mainFrame: boolean): boolean {
  if (webUrl(url) || url === 'about:blank' || url === 'about:srcdoc') {
    return true;
  }
  // Frames inside the page may hold its own blob: and data: documents.
  return !mainFrame && (url.startsWith('blob:') || url.startsWith('data:'));
}

/**
 * Locks down a `<webview>` the window is about to attach as a web embed, or
 * says no (false) when it is not one: a web address in the embeds'
 * session. Whatever the page asked for, the view is sandboxed, with no
 * Node, no preload and no webviews of its own.
 */
export function lockWebEmbedView(
  preferences: WebPreferences,
  params: Record<string, string>,
): boolean {
  if (params.partition !== WEB_EMBED_PARTITION) return false;
  if (!webUrl(params.src)) return false;
  // Electron takes the view's session from here, not from `params`.
  lockPreferences(preferences, { partition: WEB_EMBED_PARTITION });
  return true;
}

/** Whether a webview's contents are a web embed's. */
export function isWebEmbed(contents: WebContents): boolean {
  return contents.session === session.fromPartition(WEB_EMBED_PARTITION);
}

/** Keeps a running web embed to web pages: no other schemes, no windows. */
export function guardWebEmbedView(contents: WebContents): void {
  // Before its first load: no local addresses through WebRTC.
  contents.setWebRTCIPHandlingPolicy('default_public_interface_only');
  // A page may call window.open without a click: "Open in tab" is the way out.
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const stay = (event: {
    url: string;
    isMainFrame: boolean;
    preventDefault(): void;
  }) => {
    if (!embedMayNavigate(event.url, event.isMainFrame)) event.preventDefault();
  };
  contents.on('will-frame-navigate', stay);
  // Server redirects never reach `will-frame-navigate`.
  contents.on('will-redirect', stay);
  contents.on('will-attach-webview', (event) => event.preventDefault());
  refuseBluetooth(contents);
}

/** Sets up the web embeds' session. Call once the app is ready. */
export function setUpWebEmbedSession(): Session {
  const target = session.fromPartition(WEB_EMBED_PARTITION);
  target.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission)),
  );
  target.setPermissionCheckHandler((_contents, permission) =>
    ALLOWED_PERMISSIONS.has(permission),
  );
  refuseDevices(target);
  // A page in a page saves nothing: "Open in tab" downloads with a prompt.
  target.on('will-download', (event) => event.preventDefault());
  target.setUserAgent(plainUserAgent(target.getUserAgent()));
  return target;
}
