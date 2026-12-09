import { app, safeStorage } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cleanUpAfterUpdate,
  updaterCacheDirName,
  windowsPendingDir,
} from './update-cleanup.ts';
import { UpdateController } from './update-state.ts';
import { UpdateTokenStore } from './update-token.ts';

/**
 * Where builds are published. Keep in step with `publish` in
 * electron-builder.yml, which CI uses to write `latest.yml`.
 */
const FEED = {
  provider: 'github',
  owner: 'thomasmuys',
  repo: 'ariadne',
} as const;
/** First check shortly after launch, then every few hours. */
const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const CLEANUP_RETRY_MS = 30_000;

export interface Updates {
  controller: UpdateController;
  /** Stores (or with null removes) the GitHub token, then checks again. */
  setToken(token: string | null): void;
}

/**
 * Starts the update flow for an installed Windows build. Other builds (dev
 * runs, the Linux and macOS folders CI does not publish) have nothing to
 * update from and get undefined.
 */
export async function startUpdates(options: {
  prepareInstall(): Promise<boolean>;
}): Promise<Updates | undefined> {
  if (!app.isPackaged || process.platform !== 'win32') return undefined;
  const { autoUpdater } = await import('electron-updater');

  const version = app.getVersion();
  const cleanUp = (retries: number) => {
    try {
      const yml = readFileSync(
        join(process.resourcesPath, 'app-update.yml'),
        'utf8',
      );
      const name = updaterCacheDirName(yml);
      cleanUpAfterUpdate({
        version,
        versionFile: join(app.getPath('userData'), 'last-version'),
        pendingDir: name
          ? windowsPendingDir(name, process.env, app.getPath('home'))
          : undefined,
      });
    } catch (error) {
      // The installer that just started this version may still be running
      // from the folder being removed. Try again once it has exited.
      if (retries > 0) setTimeout(() => cleanUp(retries - 1), CLEANUP_RETRY_MS);
      else console.warn('[updates] cleanup failed', error);
    }
  };
  cleanUp(3);

  const tokens = new UpdateTokenStore(
    join(app.getPath('userData'), 'update-token'),
    safeStorage,
  );
  const configure = () => {
    const token = tokens.get();
    // A token alone selects GitHub's API. `private: true` would let a
    // GH_TOKEN in the environment (from the gh CLI) win over it.
    autoUpdater.setFeedURL(token ? { ...FEED, token } : { ...FEED });
  };
  // The user clicks before anything downloads or installs.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // CI publishes every build as a prerelease.
  autoUpdater.allowPrerelease = true;
  autoUpdater.logger = null;
  // Private releases are served from API asset URLs, where electron-updater
  // cannot find the blockmap, so skip asking for it.
  autoUpdater.disableDifferentialDownload = true;
  configure();

  const controller = new UpdateController({
    updater: autoUpdater,
    current: version,
    hasToken: () => tokens.has(),
    installerReady: () => {
      // Protected in the typings, set once a download finished.
      const path = (autoUpdater as unknown as { installerPath: string | null })
        .installerPath;
      return path != null && existsSync(path);
    },
    prepareInstall: options.prepareInstall,
    restart: () => {
      app.relaunch();
      app.exit(0);
    },
  });
  setTimeout(() => {
    void controller.check({ quiet: true });
    setInterval(() => void controller.check({ quiet: true }), CHECK_EVERY_MS);
  }, FIRST_CHECK_MS);

  return {
    controller,
    setToken(token) {
      tokens.set(token);
      configure();
      void controller.feedChanged();
    },
  };
}
