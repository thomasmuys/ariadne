import {
  DownloadMeter,
  paceLabel,
  type DownloadPace,
  type DownloadProgress,
} from './download-speed.ts';
import type { UpdateFit, UpdateInfoLike } from './update-fit.ts';

/**
 * The one-click update flow, kept free of Electron so it can be tested: check
 * for a newer build, download it on the user's click, then save, stop the
 * host and install. `updates.ts` wires it to electron-updater.
 */

/** Where the update flow stands, as windows show it. */
export type UpdateState = {
  current: string;
  /**
   * After an update: the older build the background service still runs on
   * while agent work finishes. Set by the main process, not the controller.
   */
  finishingOn?: string;
  /**
   * This build came back after an update to `version` failed to start, for
   * `reason`. Set by the main process, not the controller.
   */
  rolledBack?: { version: string; reason: string };
} & (
  | { status: 'idle'; checked: boolean }
  | { status: 'checking' }
  | ({ status: 'available'; version: string } & UpdateFit)
  | {
      status: 'downloading';
      version: string;
      percent: number;
      /**
       * Bytes this download fetches: only the changed parts when the update
       * downloads partially. Missing until the first report.
       */
      bytes?: number;
      /** Averaged over the last few seconds; missing until measured. */
      bytesPerSecond?: number;
      /** Missing when it cannot be estimated. */
      secondsLeft?: number;
    }
  | { status: 'installing'; version: string }
  | ({ status: 'ready'; version: string } & UpdateFit)
  | { status: 'error'; message: string }
);

/** The parts of electron-updater's `autoUpdater` this flow uses. */
export interface UpdaterLike {
  on(
    event: 'download-progress',
    listener: (progress: DownloadProgress) => void,
  ): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  off(event: 'error', listener: (error: Error) => void): unknown;
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean;
    updateInfo: UpdateInfoLike;
  } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateControllerOptions {
  updater: UpdaterLike;
  /** The running app's version. */
  current: string;
  /**
   * Saves every window's edits and stops the host. Resolves to false when the
   * user chose to keep the app open instead.
   */
  prepareInstall(): Promise<boolean>;
  /** Whether the downloaded installer is on disk, ready to run. */
  installerReady(): boolean;
  /** Right before a download starts, such as setting up a partial one. */
  beforeDownload?(): Promise<void>;
  /** Starts the app again after an install that failed once the host stopped. */
  restart(): void;
  /**
   * Right before the installer runs: arranges for this build to come back if
   * `version` fails to start. A failure here does not stop the update.
   */
  startTrial?(version: string): Promise<void>;
  /** The installer did not take over: call the trial off. */
  cancelTrial?(): void;
  /** How long to wait for the app to quit into the installer. */
  installTimeoutMs?: number;
  /**
   * Sizes the update and checks it fits on disk; `downloaded` when only the
   * install still needs room. Without it, nothing is checked.
   */
  fit?(info: UpdateInfoLike, downloaded: boolean): Promise<UpdateFit>;
  /** The clock, for tests. */
  now?(): number;
}

/** With no report for this long, a download is stalled: drop its speed. */
const STALLED_MS = 5_000;

const DOWNLOAD_FAILED =
  'Could not download the update. Check your connection and try again.';
const INSTALL_FAILED = 'Could not start the installer. Try again.';

export class UpdateController {
  readonly #options: UpdateControllerOptions;
  #state: UpdateState;
  readonly #listeners = new Set<(state: UpdateState) => void>();
  /** The request to the feed on its way, shared by checks that overlap. */
  #asking: ReturnType<UpdaterLike['checkForUpdates']> | undefined;
  /** When the last request to the feed started. */
  #lastAsked = -Infinity;
  readonly #meter = new DownloadMeter(() => this.#now());
  /** What the feed said about the build on offer. */
  #info: UpdateInfoLike | undefined;
  /** A click on Update now is checking the space before it downloads. */
  #starting = false;
  /** Drops the speed of a download that stopped reporting. */
  #stalled: ReturnType<typeof setTimeout> | undefined;

  constructor(options: UpdateControllerOptions) {
    this.#options = options;
    this.#state = { current: options.current, status: 'idle', checked: false };
    options.updater.on('download-progress', (progress) => {
      const state = this.#state;
      if (state.status !== 'downloading') return;
      const percent = Math.max(0, Math.min(100, Math.floor(progress.percent)));
      let pace: DownloadPace = this.#meter.add(progress);
      // Windows only need whole steps and a speed that reads differently;
      // reports can come many times a second.
      if (paceLabel(pace) === paceLabel(state)) {
        pace = state;
      }
      const bytes =
        typeof progress.total === 'number' && progress.total > 0
          ? progress.total
          : state.bytes;
      this.#showDownload({ ...state, percent, bytes }, pace);
      clearTimeout(this.#stalled);
      this.#stalled = setTimeout(() => {
        const now = this.#state;
        if (now.status === 'downloading') this.#showDownload(now, {});
      }, STALLED_MS);
    });
    // Failures arrive through the promises below. The emitter still needs a
    // listener, or an 'error' event with none throws.
    options.updater.on('error', () => undefined);
  }

  /** Shows the download's progress with `pace`, unless nothing changed. */
  #showDownload(
    {
      current,
      version,
      percent,
      bytes,
    }: {
      current: string;
      version: string;
      percent: number;
      bytes?: number | undefined;
    },
    { bytesPerSecond, secondsLeft }: DownloadPace,
  ): void {
    this.#setIfChanged({
      current,
      status: 'downloading',
      version,
      percent,
      ...(bytes === undefined ? {} : { bytes }),
      ...(bytesPerSecond === undefined ? {} : { bytesPerSecond }),
      ...(secondsLeft === undefined ? {} : { secondsLeft }),
    });
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  get state(): UpdateState {
    return this.#state;
  }

  /** Calls `listener` on every change. Returns an unsubscribe function. */
  onState(listener: (state: UpdateState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Looks for a newer build. A quiet check (the timer, focusing the window)
   * runs in the background: the line only changes when the answer brings
   * something new, and a network failure keeps what was there. A check while
   * a build is offered or downloaded always runs in the background, and
   * offers a newer build in its place. Nothing interrupts a download or an
   * install.
   */
  async check({ quiet = false } = {}): Promise<void> {
    const before = this.#state;
    const { status, current } = before;
    if (
      status === 'checking' ||
      status === 'downloading' ||
      status === 'installing'
    ) {
      return;
    }
    const offered = offeredVersion(before);
    if (!quiet && !offered) this.#set({ current, status: 'checking' });
    // The answer only counts if nothing else changed the line meanwhile.
    const shown = this.#state;
    let result: Awaited<ReturnType<UpdaterLike['checkForUpdates']>>;
    try {
      result = await this.#ask();
    } catch {
      // A build offered or downloaded stays on offer whatever went wrong, and
      // a quiet check keeps showing what was there: offline for a moment.
      // Check again after freeing space still measures the disk.
      if (this.#state === shown) await this.#remeasure(shown);
      if (this.#state === shown && !offered && !quiet) {
        this.#set({
          current,
          status: 'error',
          message:
            'Could not check for updates. Check your connection and try again.',
        });
      }
      return;
    }
    if (this.#state !== shown) return;
    if (result?.isUpdateAvailable) {
      await this.#offer(result.updateInfo, shown);
    } else if (!offered) {
      // Otherwise keep offering what was found before.
      this.#setIfChanged({ current, status: 'idle', checked: true });
    }
  }

  /**
   * Offers the feed's latest build with its size and whether it fits, unless
   * the line changed while that was measured. Only a newer build replaces a
   * downloaded one; the updater drops the older installer when it downloads
   * this one. While nothing is downloaded, the line names what Update now
   * would fetch: the feed's latest, even when a build offered before was
   * withdrawn.
   */
  async #offer(info: UpdateInfoLike, shown: UpdateState): Promise<void> {
    const { current } = shown;
    const { version } = info;
    if (shown.status === 'ready' && !isNewerVersion(version, shown.version)) {
      await this.#remeasure(shown);
      return;
    }
    const fit = await this.#fit(info, false);
    if (this.#state !== shown) return;
    this.#info = info;
    this.#setIfChanged({ current, status: 'available', version, ...fit });
  }

  /**
   * Measures again the build on offer that did not fit, for Check again
   * after the user freed space. Needs no answer from the feed.
   */
  async #remeasure(shown: UpdateState): Promise<void> {
    if (shown.status !== 'available' && shown.status !== 'ready') return;
    if (shown.space !== 'short') return;
    const { current, status, version } = shown;
    const fit = await this.#fit(this.#info, status === 'ready');
    if (this.#state !== shown) return;
    this.#setIfChanged({ current, status, version, ...fit });
  }

  /** The build on offer's size and space; nothing when it cannot tell. */
  async #fit(
    info: UpdateInfoLike | undefined,
    downloaded: boolean,
  ): Promise<UpdateFit> {
    if (!info || !this.#options.fit) return {};
    try {
      return await this.#options.fit(info, downloaded);
    } catch (error) {
      // Not knowing the space must not block an update that may well fit.
      console.warn('[updates] could not measure the update', error);
      return {};
    }
  }

  /**
   * A quiet check, unless one started less than `minAgeMs` ago. For checks
   * on focus, which can come many times a minute.
   */
  async checkIfDue(minAgeMs: number): Promise<void> {
    const now = this.#now();
    if (now - this.#lastAsked < minAgeMs) return;
    await this.check({ quiet: true });
  }

  /**
   * Asks the feed, sharing a request already on its way: a quiet check and
   * the user's click at the same moment make one request.
   */
  #ask(): ReturnType<UpdaterLike['checkForUpdates']> {
    if (this.#asking) return this.#asking;
    this.#lastAsked = this.#now();
    const asking = this.#options.updater.checkForUpdates().finally(() => {
      if (this.#asking === asking) this.#asking = undefined;
    });
    this.#asking = asking;
    return asking;
  }

  /**
   * The one click: downloads the available build, then installs it and
   * restarts. On a build that is already downloaded, only installs.
   */
  async update(): Promise<void> {
    const state = this.#state;
    if (state.status !== 'ready' && state.status !== 'available') return;
    const { current, version } = state;
    // Without a way to measure, the download starts on the click itself.
    const fit = this.#options.fit ? await this.#fitBeforeUpdate(state) : {};
    if (!fit) return;
    if (fit.space === 'short') {
      // Refuse before anything downloads or stops, and say why.
      this.#set({ current, status: state.status, version, ...fit });
      return;
    }
    if (state.status === 'ready') return this.#install(version);
    this.#meter.reset();
    this.#set({ current, status: 'downloading', version, percent: 0 });
    try {
      try {
        await this.#options.beforeDownload?.();
      } catch {
        // Only a partial download is lost: the whole installer still comes.
      }
      await this.#options.updater.downloadUpdate();
    } catch {
      this.#set({ current, status: 'error', message: DOWNLOAD_FAILED });
      return;
    } finally {
      clearTimeout(this.#stalled);
    }
    await this.#install(version);
  }

  /**
   * Measures the room again right before Update now does anything. Undefined
   * when another click is already measuring, or a check offered another
   * build meanwhile: that one is the user's to start.
   */
  async #fitBeforeUpdate(
    state: UpdateState & { status: 'available' | 'ready' },
  ): Promise<UpdateFit | undefined> {
    if (this.#starting) return undefined;
    this.#starting = true;
    let fit: UpdateFit;
    try {
      fit = await this.#fit(this.#info, state.status === 'ready');
    } finally {
      this.#starting = false;
    }
    // Anything new meanwhile (another build, a newer measure) is the user's
    // to act on.
    return this.#state === state ? fit : undefined;
  }

  async #install(version: string): Promise<void> {
    const { current } = this.#state;
    if (!this.#options.installerReady()) {
      // Nothing to install: say so before stopping anything.
      this.#set({ current, status: 'available', version });
      return;
    }
    this.#set({ current, status: 'installing', version });
    let prepared: boolean;
    try {
      prepared = await this.#options.prepareInstall();
    } catch {
      prepared = false;
    }
    if (!prepared) {
      // The user kept the app open: offer the downloaded build again.
      this.#set({ current, status: 'ready', version });
      return;
    }
    try {
      await this.#options.startTrial?.(version);
    } catch (error) {
      console.warn('[updates] installing without a way back', error);
    }
    // The host has stopped, so if the installer does not take over, this
    // session cannot go on as it was: start the app again. electron-updater
    // reports such a failure only as an 'error' event, either at once (and
    // the app never quits) or after it scheduled the quit (and the app would
    // close for good).
    const { updater } = this.#options;
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      clearTimeout(timer);
      updater.off('error', fail);
      try {
        this.#options.cancelTrial?.();
      } catch {
        // The restarted build removes the record too.
      }
      this.#set({ current, status: 'error', message: INSTALL_FAILED });
      this.#options.restart();
    };
    // A failed background check also emits 'error': let one on its way end
    // first, so it is not taken for the installer failing.
    await this.#asking?.catch(() => undefined);
    const timer = setTimeout(fail, this.#options.installTimeoutMs ?? 20_000);
    updater.on('error', fail);
    try {
      // Silent install, then start the new version.
      updater.quitAndInstall(true, true);
    } catch {
      fail();
    }
  }

  /** Sets `state` unless the line already shows exactly that. */
  #setIfChanged(state: UpdateState): void {
    if (sameState(this.#state, state)) return;
    this.#set(state);
  }

  #set(state: UpdateState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }
}

/** The build on offer or downloaded, if any. */
function offeredVersion(state: UpdateState): string | undefined {
  return state.status === 'available' || state.status === 'ready'
    ? state.version
    : undefined;
}

function sameState(a: UpdateState, b: UpdateState): boolean {
  const keys = Object.keys(a) as (keyof UpdateState)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}

/**
 * Whether `version` should replace `than` as the build on offer: newer, or
 * different when either cannot be read as a release number.
 */
export function isNewerVersion(version: string, than: string): boolean {
  return version !== than && !isOlderVersion(version, than);
}

/** "build 92" for CI builds (0.1.92), the plain version otherwise. */
export function buildLabel(version: string): string {
  const build = /^0\.1\.(\d+)$/.exec(version);
  return build ? `build ${build[1]}` : `version ${version}`;
}

/**
 * Whether `version` is a real release older than `than` (`0.1.89` before
 * `0.1.92`). A dev host's `0.0.0` and anything unreadable are not.
 */
export function isOlderVersion(version: string, than: string): boolean {
  const parse = (value: string) =>
    /^\d+\.\d+\.\d+$/.test(value) ? value.split('.').map(Number) : undefined;
  const a = parse(version);
  const b = parse(than);
  if (!a || !b || version === '0.0.0') return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i]! < b[i]!;
  }
  return false;
}
