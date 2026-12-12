import { app, net } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  fetchGoodInstaller,
  findGoodInstaller,
  keepGoodInstaller,
} from './good-installer.ts';
import {
  cleanUpAfterUpdate,
  updaterCacheDirName,
  removeOldUpdateToken,
  removeUpdaterLeftovers,
  windowsPendingDir,
  windowsUpdaterDir,
} from './update-cleanup.ts';
import {
  beginTrial,
  recallRollback,
  rememberRollback,
  removeTrial,
  TRIAL_FILE,
  TrialGuard,
  writeTrial,
} from './update-rollback.ts';
import { relaunchArgs } from './background/start-mode.ts';
import { windowsRuntimeRoot } from './host-runtime.ts';
import { measureUpdate } from './update-fit.ts';
import { PartialUpdates } from './partial-update.ts';
import { folderSize, freeSpace } from './update-space.ts';
import { isOlderVersion, UpdateController } from './update-state.ts';

/**
 * Where builds are published. Keep in step with `publish` in
 * electron-builder.yml, which CI uses to write `latest.yml`.
 */
export const FEED = {
  provider: 'github',
  owner: 'thomasmuys',
  repo: 'ariadne',
} as const;
/**
 * First check shortly after launch, then every half hour, and when a window
 * gets focus if the last check is older than ten minutes.
 */
const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 30 * 60 * 1000;
const FOCUS_CHECK_MS = 10 * 60 * 1000;
const CLEANUP_RETRY_MS = 30_000;
const CLEANUP_RETRIES = 3;

export interface Updates {
  controller: UpdateController;
  /** This build is on trial after an update: tell it how the start goes. */
  trial?: TrialGuard;
  /** This build came back after an update to another build failed to start. */
  rolledBack?: { version: string; reason: string };
  /** This very start is the one that came back (said once, not at every start). */
  justRolledBack?: boolean;
}

/** How to run the rollback watchdog from outside the install folder. */
export interface WatchdogRuntime {
  /** Electron's executable in a copy of the app, run in Node mode. */
  nodePath: string;
  /** `rollback-watchdog.mjs` in that copy. */
  script: string;
}

/**
 * Create this (empty) file in the app's data folder to make the next update's
 * new build close at once, as a broken build would, and so try the rollback.
 * The new build removes it.
 */
const BREAK_NEXT_UPDATE = 'break-next-update';

/**
 * Starts the update flow for an installed Windows build. Other builds (dev
 * runs, the Linux and macOS folders CI does not publish) have nothing to
 * update from and get undefined.
 */
export async function startUpdates(options: {
  prepareInstall: () => Promise<boolean>;
  /** Where to run the rollback watchdog from, made on demand. */
  watchdog: () => Promise<WatchdogRuntime | undefined>;
  /** This build failed its trial: stop the host and quit, for the rollback. */
  onBadStart: (reason: string) => void;
  /** Why the host cannot be reached right now, if it cannot. */
  hostProblem: () => string | undefined;
  /** No window shows, in the tray: the update comes back there. */
  inTray: () => boolean;
}): Promise<Updates | undefined> {
  if (!app.isPackaged || process.platform !== 'win32') return undefined;

  const version = app.getVersion();
  const userData = app.getPath('userData');
  const trialFile = join(userData, TRIAL_FILE);
  const localData =
    process.env.LOCALAPPDATA || join(app.getPath('home'), 'AppData', 'Local');
  const goodDir = join(localData, 'ariadne-rollback');
  const started = beginTrial({
    file: trialFile,
    version,
    pid: process.pid,
    now: Date.now(),
  });
  if (started.kind === 'trial') {
    const breakFile = join(userData, BREAK_NEXT_UPDATE);
    if (existsSync(breakFile)) {
      rmSync(breakFile, { force: true });
      // As a build that crashes at start: no window, no word to the watchdog.
      app.exit(1);
      return undefined;
    }
  }
  const { autoUpdater } = await import('electron-updater');

  let pendingDir: string | undefined;
  /** electron-updater's own folder, where partial downloads start from. */
  let updaterDir: string | undefined;
  /** Whether `pending` holds a download being made or waiting to install. */
  let downloadInUse = () => false;
  const cleanUp = (retries: number) => {
    // A retry must not take a download the user started meanwhile.
    if (retries < CLEANUP_RETRIES && downloadInUse()) return;
    try {
      const yml = readFileSync(
        join(process.resourcesPath, 'app-update.yml'),
        'utf8',
      );
      const name = updaterCacheDirName(yml);
      pendingDir = name
        ? windowsPendingDir(name, process.env, app.getPath('home'))
        : undefined;
      updaterDir = name
        ? windowsUpdaterDir(name, process.env, app.getPath('home'))
        : undefined;
      // Only at launch: a retry below may run while a download is going.
      if (updaterDir && retries === CLEANUP_RETRIES) {
        removeUpdaterLeftovers(updaterDir);
      }
      cleanUpAfterUpdate({
        version,
        versionFile: join(userData, 'last-version'),
        // On trial, the download is the installer to keep once this build
        // proves itself.
        pendingDir: started.kind === 'trial' ? undefined : pendingDir,
      });
    } catch (error) {
      // The installer that just started this version may still be running
      // from the folder being removed. Try again once it has exited.
      if (retries > 0) setTimeout(() => cleanUp(retries - 1), CLEANUP_RETRY_MS);
      else console.warn('[updates] cleanup failed', error);
    }
  };
  cleanUp(CLEANUP_RETRIES);

  try {
    removeOldUpdateToken(userData);
  } catch (error) {
    console.warn('[updates] could not remove the old update token', error);
  }

  /**
   * A build installed by hand has no download to keep: fetch its installer
   * from its release, so its first update has a way back.
   */
  let fetching: Promise<unknown> | undefined;
  const ensureGoodInstaller = () => {
    if (findGoodInstaller(goodDir, version)) return;
    fetching ??= fetchGoodInstaller({
      version,
      goodDir,
      owner: FEED.owner,
      repo: FEED.repo,
      fetch: (url, init) => net.fetch(url, init),
    })
      .catch((error: unknown) =>
        console.warn("[updates] could not fetch this build's installer", error),
      )
      .finally(() => {
        fetching = undefined;
      });
  };
  // The user clicks before anything downloads or installs.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // CI publishes every build as a prerelease.
  autoUpdater.allowPrerelease = true;
  autoUpdater.logger = null;
  // Public releases, read without a token. Without `private: true`, a
  // GH_TOKEN in the environment (from the gh CLI) is not used either.
  // Downloads only what changed when it can (`partial-update.ts`).
  autoUpdater.setFeedURL({ ...FEED });

  const partial = new PartialUpdates({
    updaterDir: () => updaterDir,
    version,
    feed: FEED,
    fetch: (url, init) => net.fetch(url, init),
  });

  // The next build takes about as much room as this one: measure it once.
  const installDir = dirname(process.execPath);
  let installedBytes: Promise<number | undefined> | undefined;
  /** No window showed when the user started the install: it comes back in the tray. */
  let installInTray = false;
  const controller: UpdateController = new UpdateController({
    updater: autoUpdater,
    current: version,
    fit: (info, downloaded) =>
      measureUpdate({
        info,
        downloaded,
        // Where electron-updater downloads to, or the folder it goes in.
        downloadDir: pendingDir ?? localData,
        installDir,
        runtimeDir: windowsRuntimeRoot(
          process.env,
          app.getPath('home'),
          'ariadne',
        ),
        installedBytes: () => {
          // A folder that could not be read is tried again next time.
          installedBytes ??= folderSize(installDir).then((bytes) => {
            if (bytes === undefined) installedBytes = undefined;
            return bytes;
          });
          return installedBytes;
        },
        freeSpace,
        partialBytes: () => partial.bytesFor(info.version),
      }),
    beforeDownload: () => partial.prepare(),
    installerReady: () => {
      // Protected in the typings, set once a download finished.
      const path = (autoUpdater as unknown as { installerPath: string | null })
        .installerPath;
      return path != null && existsSync(path);
    },
    prepareInstall: () => {
      // Before the windows close for the install: whether one showed.
      installInTray = options.inTray();
      return options.prepareInstall();
    },
    startTrial: async (to) => {
      const installer = findGoodInstaller(goodDir, version);
      if (!installer)
        throw new Error(`No installer of ${version} to go back to`);
      const watchdog = await options.watchdog();
      if (!watchdog) throw new Error('No place to run the watchdog from');
      writeTrial(trialFile, {
        from: version,
        to,
        installer,
        startedAt: Date.now(),
        state: 'installing',
        ...(installInTray ? { inTray: true } : {}),
      });
      const child = spawn(watchdog.nodePath, [watchdog.script, trialFile], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        // Outlives the app and the installer that replaces it.
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.once('error', (error) => {
        console.warn('[updates] the rollback watchdog did not start', error);
        removeTrial(trialFile);
      });
      child.unref();
    },
    cancelTrial: () => removeTrial(trialFile),
    restart: () => {
      // In the tray, as before the update started.
      app.relaunch({
        args: relaunchArgs(process.argv.slice(1), installInTray),
      });
      app.exit(0);
    },
  });
  downloadInUse = () =>
    ['downloading', 'ready', 'installing'].includes(controller.state.status);
  // Said until a build at least as new as the failed one runs, so the user
  // knows why the update is offered again.
  const rollbackFile = join(userData, 'rolled-back.json');
  if (started.kind === 'rolled-back') {
    rememberRollback(rollbackFile, {
      version: started.trial.to,
      reason: started.trial.reason ?? 'it did not start',
    });
  }
  const rolledBack = recallRollback(rollbackFile, isOlderVersion, version);

  let trial: TrialGuard | undefined;
  if (started.kind === 'trial') {
    trial = new TrialGuard({
      file: trialFile,
      trial: started.trial,
      // Never blocks the main process: the first window is loading its lists.
      onGood: () =>
        void (
          pendingDir
            ? keepGoodInstaller({
                pendingDir,
                goodDir,
                version,
                downloadInUse: () => downloadInUse(),
              })
            : Promise.resolve()
        ).then(ensureGoodInstaller),
      onBad: options.onBadStart,
      lastProblem: options.hostProblem,
    });
  } else {
    setTimeout(ensureGoodInstaller, FIRST_CHECK_MS);
  }
  // So its updates download only what changed, even once its release is gone.
  setTimeout(() => void partial.keep(), FIRST_CHECK_MS);
  setTimeout(() => {
    void controller.check({ quiet: true });
    setInterval(() => void controller.check({ quiet: true }), CHECK_EVERY_MS);
    app.on(
      'browser-window-focus',
      () => void controller.checkIfDue(FOCUS_CHECK_MS),
    );
  }, FIRST_CHECK_MS);

  return {
    controller,
    ...(trial ? { trial } : {}),
    ...(rolledBack ? { rolledBack } : {}),
    ...(started.kind === 'rolled-back' ? { justRolledBack: true } : {}),
  };
}
