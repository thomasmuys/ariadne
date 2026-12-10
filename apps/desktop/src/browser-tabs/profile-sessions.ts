import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { app, session, type Session } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import {
  BROWSER_PROFILE_ACTION_CHANNEL,
  BROWSER_PROFILES_CHANNEL,
  GET_BROWSER_PROFILES_CHANNEL,
} from './channels.ts';
import { ProfileService } from './profile-service.ts';
import { ProfileStore } from './profile-store.ts';
import { parseProfileAction } from './profiles.ts';

/** Permissions web pages get; everything else is refused. */
const ALLOWED_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
]);

/**
 * A profile's browsing session, set up once: few permissions, and a user
 * agent without Electron's and the app's names, which some sites refuse.
 */
function browserSession(partition: string): Session {
  const browsing = session.fromPartition(partition);
  browsing.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission)),
  );
  browsing.setPermissionCheckHandler((_contents, permission) =>
    ALLOWED_PERMISSIONS.has(permission),
  );
  const hidden = [`Electron/`, `${app.getName()}/`];
  browsing.setUserAgent(
    browsing
      .getUserAgent()
      .split(' ')
      .filter((part) => !hidden.some((name) => part.startsWith(name)))
      .join(' '),
  );
  // Downloads keep Electron's default: the user picks where to save each one.
  return browsing;
}

/**
 * The user's browser profiles, kept in the app's data folder, and each
 * one's session. Every window hears about changes; deleting a profile
 * closes its tabs (`closeProfile`) and clears its cookies and storage.
 * Read once the app is ready: the data folder is known only then.
 */
export function setUpProfiles(
  windows: AppWindows,
  closeProfile: (profile: string) => void,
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
      openSession: browserSession,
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
