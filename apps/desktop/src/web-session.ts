import { protocol, session } from 'electron';
import {
  ARTIFACT_URL_SCHEME,
  FILE_URL_SCHEME,
  fileIdFromUrl,
  MAIL_URL_SCHEME,
} from '@ariadne/contracts';
import { setUpArtifactViews } from './artifact-views.ts';
import type { HostClient } from './host-client.ts';
import { serveMail } from './mail/scheme.ts';
import { setUpWebEmbedSession } from './web-embed-views.ts';
import { APP_REFERER, isPlayerUrl, PLAYER_URLS } from './web-links.ts';

/**
 * Pages show stored images from ariadne-file:// URLs, artifacts from
 * ariadne-artifact:// URLs and mail from ariadne-mail://, all served from
 * the host. Electron only takes
 * this before the app is ready, and only once.
 */
export function registerAppSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: FILE_URL_SCHEME, privileges: { standard: true, secure: true } },
    {
      scheme: ARTIFACT_URL_SCHEME,
      privileges: { standard: true, secure: true },
    },
    { scheme: MAIL_URL_SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

/**
 * What the windows' web session allows: video players may go fullscreen and
 * get a Referer, stored files come from the host, and artifacts and web
 * embeds run in sessions of their own. Call once the app is ready.
 */
export function setUpSession(client: HostClient): void {
  // The only permission granted: video players may go fullscreen.
  session.defaultSession.setPermissionRequestHandler(
    (_contents, permission, callback, details) =>
      callback(
        permission === 'fullscreen' && isPlayerUrl(details.requestingUrl),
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
  protocol.handle(FILE_URL_SCHEME, async (request) => {
    const id = fileIdFromUrl(request.url);
    if (!id || request.method !== 'GET') {
      return new Response(null, { status: 404 });
    }
    try {
      const file = await client.call('files.get', { id });
      return new Response(Buffer.from(file.data, 'base64'), {
        headers: {
          'content-type': file.type,
          // Stored files never change: the same id is always the same bytes.
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  setUpArtifactViews(client);
  serveMail(client);
  setUpWebEmbedSession();
}
