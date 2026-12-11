import { join } from 'node:path';
import { app } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import {
  GET_ON_START_CHANNEL,
  ON_START_CHANNEL,
  SET_ON_START_CHANNEL,
} from './channels.ts';
import { MAX_TABS } from './tab-list.ts';
import {
  isOnStart,
  MAX_SESSION_FILE_CHARS,
  OnStartStore,
  type SessionStore,
} from './tab-session.ts';

/** Longest pinned tabs' file of older builds read: `MAX_TABS` long addresses fit. */
const MAX_PINNED_FILE_CHARS = MAX_TABS * (8 * 1024 + 100);

/**
 * The browser's tabs, kept in a file for the next start, and Settings ›
 * Browser's On start, which says whether they come back. Made on first use,
 * once the app is ready: the data folder is known only then. `check` throws
 * for a profile that no longer exists.
 */
export function setUpTabSession(
  windows: AppWindows,
  check: (profile: string) => void,
): () => SessionStore {
  let onStart: OnStartStore | undefined;
  const folder = () => app.getPath('userData');
  const choice = () =>
    (onStart ??= new OnStartStore(join(folder(), 'browser-start.json')));
  windows.handle(GET_ON_START_CHANNEL, () => choice().get());
  windows.handle(SET_ON_START_CHANNEL, (_event, value) => {
    if (!isOnStart(value)) throw new Error('Not a choice for the start');
    try {
      choice().set(value);
    } catch (error) {
      // The choice holds until the app quits; only remembering it failed.
      console.warn('Could not save what the browser shows at start', error);
    }
    windows.send(ON_START_CHANNEL, value);
  });
  return () => {
    const file = join(folder(), 'browser-tabs.json');
    return {
      // Older builds kept only the pinned tabs, in a file of their own.
      load: () =>
        readJsonFile(file, MAX_SESSION_FILE_CHARS) ??
        readJsonFile(
          join(folder(), 'browser-pinned-tabs.json'),
          MAX_PINNED_FILE_CHARS,
        ),
      save: (session) => writeJsonFile(file, session),
      known(profile) {
        try {
          check(profile);
          return true;
        } catch {
          return false;
        }
      },
      onStart: () => choice().get(),
    };
  };
}
