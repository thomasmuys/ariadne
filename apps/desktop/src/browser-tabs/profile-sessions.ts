import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  app,
  session,
  type DownloadItem,
  type Event,
  type Session,
  type WebContents,
} from 'electron';
import type { AppWindows } from '../app-windows.ts';
import { plainUserAgent } from '../session-locks.ts';
import {
  BROWSER_PROFILE_ACTION_CHANNEL,
  BROWSER_PROFILES_CHANNEL,
  GET_BROWSER_PROFILES_CHANNEL,
} from './channels.ts';
import { ProfileService } from './profile-service.ts';
import { ProfileStore } from './profile-store.ts';
import { parseProfileAction } from './profiles.ts';

/** Sessions whose downloads already go to `onDownload`. */
const hooked = new WeakSet<Session>();

/** Permissions web pages get; everything else is refused. */
const ALLOWED_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
]);

/** Electron's `will-download`: a page in the session started a download. */
export type OnDownload = (
  event: Event,
  item: DownloadItem,
  contents: WebContents | null,
) => void;

/**
 * A profile's browsing session, set up once: few permissions, a user agent
 * without Electron's and the app's names, which some sites refuse, and its
 * downloads handed to `onDownload`.
 */
function browserSession(partition: string, onDownload: OnDownload): Session {
  const browsing = session.fromPartition(partition);
  browsing.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission)),
  );
  browsing.setPermissionCheckHandler((_contents, permission) =>
    ALLOWED_PERMISSIONS.has(permission),
  );
  browsing.setUserAgent(plainUserAgent(browsing.getUserAgent()));
  // A session lives as long as the app, so its listener is added once.
  if (!hooked.has(browsing)) {
    hooked.add(browsing);
    browsing.on('will-download', onDownload);
  }
  return browsing;
}

/**
 * The user's browser profiles, kept in the app's data folder, and each
 * one's session. Every window hears about changes; deleting a profile
 * closes its tabs (`closeProfile`) and clears its cookies and storage.
 * Downloads in every profile go to `onDownload`.
 * Read once the app is ready: the data folder is known only then.
 */
export function setUpProfiles(
  windows: AppWindows,
  closeProfile: (profile: string) => void,
  onDownload: OnDownload,
): () => ProfileService<Session> {
  let service: ProfileService<Session> | undefined;
  const profiles = () => {
    if (service) return service;
    const store = new ProfileStore(
      join(app.getPath('userData'), 'browser-profiles.json'),
    );
    service = new ProfileService<Session>({
      saved: store.load(),
      save: (list) => store.save(list),
      newId: () => `p-${randomBytes(6).toString('hex')}`,
      broadcast: (state) => windows.send(BROWSER_PROFILES_CHANNEL, state),
      closeProfile,
      openSession: (partition) => browserSession(partition, onDownload),
      async clearPartition(partition) {
        const gone = session.fromPartition(partition);
        await Promise.all([gone.clearStorageData(), gone.clearCache()]);
      },
    });
    return service;
  };

  windows.handle(GET_BROWSER_PROFILES_CHANNEL, () => profiles().state());
  windows.handle(BROWSER_PROFILE_ACTION_CHANNEL, (_event, value) => {
    const action = parseProfileAction(value);
    if (!action) throw new Error('Not a profile action');
    return profiles().act(action);
  });
  return profiles;
}
