import { protocol, session, type WebContents } from 'electron';
import {
  ARTIFACT_URL_SCHEME,
  FILE_URL_SCHEME,
  MAIL_URL_SCHEME,
} from '@ariadne/contracts';
import { setUpEmbeddedViews } from './embedded-views.ts';
import { serveFiles } from './files/handlers.ts';
import type { HostClient } from './host-client.ts';
import { serveMail } from './mail/scheme.ts';
import { APP_REFERER, isPlayerUrl, PLAYER_URLS } from './web-links.ts';

/**
 * Pages show stored files from ariadne-file:// URLs, artifacts from
 * ariadne-artifact:// URLs and mail from ariadne-mail://, all served from
 * the host. Electron only takes
 * this before the app is ready, and only once.
 */
export function registerAppSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    // `stream` lets players seek in sound and video from the file store.
    {
      scheme: FILE_URL_SCHEME,
      privileges: { standard: true, secure: true, stream: true },
    },
    {
      scheme: ARTIFACT_URL_SCHEME,
      privileges: { standard: true, secure: true },
    },
    { scheme: MAIL_URL_SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

/**
 * What the windows' web session allows: video players may go fullscreen and
 * get a Referer, the app's own windows may list the computer's fonts (for
 * Settings › Appearance › Page font), stored files come from the host, and
 * artifacts and web embeds run in sessions of their own. Call once the app
 * is ready.
 */
export function setUpSession(
  client: HostClient,
  isAppWindow: (contents: WebContents) => boolean,
): void {
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback, details) =>
      callback(
        (permission === 'fullscreen' && isPlayerUrl(details.requestingUrl)) ||
          (permission === 'local-fonts' &&
            details.isMainFrame &&
            isAppWindow(contents)),
      ),
  );
  // Pages load from disk, so players get no Referer. YouTube refuses to play
  // without one (error 153) and asks apps to send their app id instead.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: PLAYER_URLS },
    (details, callback) => {
      const headers = { ...details.requestHeaders };
      if (!headers.Referer) headers.Referer = APP_REFERER;
      callback({ requestHeaders: headers });
    },
  );
  serveFiles(client);
  setUpEmbeddedViews(client);
  serveMail(client);
}
