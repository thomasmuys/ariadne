import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { app, session, type Session } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import {
  BROWSER_PROFILE_ACTION_CHANNEL,
  BROWSER_PROFILES_CHANNEL,
  GET_BROWSER_PROFILES_CHANNEL,
} from './channels.ts';
import { ProfileStore } from './profile-store.ts';
import {
  AGENT_PROFILE_ID,
  parseProfileAction,
  profilePartition,
  ProfileList,
  type ProfileAction,
} from './profiles.ts';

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

export interface ProfileSessions {
  /** The session of a profile, made on first use; throws for an unknown one. */
  sessionOf(profile: string): Session;
  /** Throws when a window names a profile that no longer exists. */
  check(profile: string): void;
}

/**
 * The user's browser profiles, kept in the app's data folder, and each
 * one's session. Every window hears about changes; deleting a profile
 * closes its tabs (`closeProfile`) and clears its cookies and storage.
 */
export function setUpProfiles(
  windows: AppWindows,
  closeProfile: (profile: string) => void,
): ProfileSessions {
  let store: ProfileStore | undefined;
  let list: ProfileList | undefined;
  const sessions = new Map<string, Session>();

  /** Read once the app is ready: the data folder is known only then. */
  function profiles(): ProfileList {
    if (list) return list;
    store = new ProfileStore(
      join(app.getPath('userData'), 'browser-profiles.json'),
    );
    list = new ProfileList(
      store.load(),
      () => `p-${randomBytes(6).toString('hex')}`,
    );
    return list;
  }

  const known = (profile: string) =>
    profile === AGENT_PROFILE_ID || !!profiles().get(profile);

  function check(profile: string): void {
    if (!known(profile)) throw new Error('That profile no longer exists.');
  }

  async function act(action: ProfileAction): Promise<void> {
    const own = profiles();
    if (action.type === 'create') own.create(action.name);
    else if (action.type === 'rename') {
      if (!own.rename(action.id, action.name)) return;
    } else own.delete(action.id);
    store?.save(own.state().profiles);
    windows.send(BROWSER_PROFILES_CHANNEL, own.state());
    if (action.type !== 'delete') return;
    closeProfile(action.id);
    sessions.delete(action.id);
    // Sign-ins go with the profile; a profile made later starts clean.
    const gone = session.fromPartition(profilePartition(action.id));
    await Promise.all([gone.clearStorageData(), gone.clearCache()]);
  }

  windows.handle(GET_BROWSER_PROFILES_CHANNEL, () => profiles().state());
  windows.handle(BROWSER_PROFILE_ACTION_CHANNEL, (_event, value) => {
    const action = parseProfileAction(value);
    if (!action) throw new Error('Not a profile action');
    return act(action);
  });

  return {
    check,
    sessionOf(profile) {
      check(profile);
      let made = sessions.get(profile);
      if (!made) {
        made = browserSession(profilePartition(profile));
        sessions.set(profile, made);
      }
      return made;
    },
  };
}
