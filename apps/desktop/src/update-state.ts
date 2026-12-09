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
  | { status: 'needs-token'; refused: boolean }
  | { status: 'available'; version: string }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'installing'; version: string }
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string }
);

/** The parts of electron-updater's `autoUpdater` this flow uses. */
export interface UpdaterLike {
  on(
    event: 'download-progress',
    listener: (progress: { percent: number }) => void,
  ): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  off(event: 'error', listener: (error: Error) => void): unknown;
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean;
    updateInfo: { version: string };
  } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateControllerOptions {
  updater: UpdaterLike;
  /** The running app's version. */
  current: string;
  /** Whether a GitHub token for the release feed is stored. */
  hasToken(): boolean;
  /**
   * Saves every window's edits and stops the host. Resolves to false when the
   * user chose to keep the app open instead.
   */
  prepareInstall(): Promise<boolean>;
  /** Whether the downloaded installer is on disk, ready to run. */
  installerReady(): boolean;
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
  /** The clock, for tests. */
  now?(): number;
}

type CheckAnswer =
  | { result: Awaited<ReturnType<UpdaterLike['checkForUpdates']>> }
  | { error: unknown };

const DOWNLOAD_FAILED =
  'Could not download the update. Check your connection and try again.';
const INSTALL_FAILED = 'Could not start the installer. Try again.';

/**
 * Whether GitHub refused access: 404 for a private repository without a
 * token, 401 or 403 for a token it refuses. electron-updater wraps the
 * check's errors, so there only the message still carries the status. A
 * download only counts its own status: a 404 there is a release that went
 * away, not a token problem.
 */
export function isAccessError(
  error: unknown,
  { during }: { during: 'check' | 'download' },
): boolean {
  if (!(error instanceof Error)) return false;
  // GitHub's rate limit also answers 403.
  if (/rate limit/i.test(error.message)) return false;
  const status = (error as { statusCode?: unknown }).statusCode;
  if (during === 'download') return status === 401 || status === 403;
  if (status === 401 || status === 403 || status === 404) return true;
  // A release without update files is not an access problem.
  if (
    (error as { code?: unknown }).code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
  )
    return false;
  return /HttpError: (401|403|404)\b/.test(error.message);
}

export class UpdateController {
  readonly #options: UpdateControllerOptions;
  #state: UpdateState;
  readonly #listeners = new Set<(state: UpdateState) => void>();
  /** Bumped when the feed changes, so an older check's answer is dropped. */
  #generation = 0;
  /** The request to the feed on its way, shared by checks that overlap. */
  #asking: ReturnType<UpdaterLike['checkForUpdates']> | undefined;
  #askingGeneration = 0;
  /** When the last request to the feed started. */
  #lastAsked = -Infinity;

  constructor(options: UpdateControllerOptions) {
    this.#options = options;
    this.#state = { current: options.current, status: 'idle', checked: false };
    options.updater.on('download-progress', ({ percent }) => {
      const state = this.#state;
      if (state.status !== 'downloading') return;
      const rounded = Math.max(0, Math.min(100, Math.floor(percent)));
      // Progress arrives many times a second; windows only need whole steps.
      if (rounded !== state.percent) this.#set({ ...state, percent: rounded });
    });
    // Failures arrive through the promises below. The emitter still needs a
    // listener, or an 'error' event with none throws.
    options.updater.on('error', () => undefined);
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
   * The feed changed (a new token): forget what the old one said, even an
   * answer still on its way, and check again.
   */
  async feedChanged(): Promise<void> {
    const { status, current } = this.#state;
    if (
      status === 'downloading' ||
      status === 'installing' ||
      status === 'ready'
    )
      return;
    this.#generation++;
    // A request on its way still asks the old feed: `#ask` waits it out.
    this.#set({ current, status: 'idle', checked: false });
    await this.check();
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
    const offered =
      before.status === 'available' || before.status === 'ready'
        ? before.version
        : undefined;
    if (!quiet && !offered) this.#set({ current, status: 'checking' });
    // The answer only counts if nothing else changed the line meanwhile.
    const shown = this.#state;
    const generation = this.#generation;
    let answer: CheckAnswer;
    try {
      answer = { result: await this.#ask() };
    } catch (error) {
      answer = { error };
    }
    if (generation !== this.#generation || this.#state !== shown) return;
    if ('result' in answer) {
      const { result } = answer;
      if (result?.isUpdateAvailable) {
        const { version } = result.updateInfo;
        // Only a newer build replaces a downloaded one; the updater drops
        // the older installer when it downloads this one. While nothing is
        // downloaded, the line names what Update now would fetch: the feed's
        // latest, even when a build offered before was withdrawn.
        if (
          before.status === 'ready' &&
          !isNewerVersion(version, before.version)
        )
          return;
        this.#setIfChanged({ current, status: 'available', version });
      } else if (!offered) {
        // Otherwise keep offering what was found before.
        this.#setIfChanged({ current, status: 'idle', checked: true });
      }
      return;
    }
    // A build offered or downloaded stays on offer whatever went wrong; a
    // refused token shows up when the user downloads.
    if (offered) return;
    const { error } = answer;
    if (isAccessError(error, { during: 'check' })) {
      this.#setIfChanged({
        current,
        status: 'needs-token',
        refused: this.#options.hasToken(),
      });
    } else if (!quiet) {
      // A quiet check keeps showing what was there: offline for a moment.
      this.#set({
        current,
        status: 'error',
        message:
          'Could not check for updates. Check your connection and try again.',
      });
    }
  }

  /**
   * A quiet check, unless one started less than `minAgeMs` ago. For checks
   * on focus, which can come many times a minute.
   */
  async checkIfDue(minAgeMs: number): Promise<void> {
    const now = this.#options.now?.() ?? Date.now();
    if (now - this.#lastAsked < minAgeMs) return;
    await this.check({ quiet: true });
  }

  /**
   * Asks the feed, sharing a request already on its way: a quiet check and
   * the user's click at the same moment make one request.
   */
  #ask(): ReturnType<UpdaterLike['checkForUpdates']> {
    const generation = this.#generation;
    if (this.#asking) {
      if (this.#askingGeneration === generation) return this.#asking;
      // That request still asks the old feed, and the updater hands it to
      // any check until it ends: ask again once it has.
      return this.#asking.then(
        () => this.#ask(),
        () => this.#ask(),
      );
    }
    this.#lastAsked = this.#options.now?.() ?? Date.now();
    const asking = this.#options.updater.checkForUpdates().finally(() => {
      if (this.#asking === asking) this.#asking = undefined;
    });
    this.#asking = asking;
    this.#askingGeneration = generation;
    return asking;
  }

  /**
   * The one click: downloads the available build, then installs it and
   * restarts. On a build that is already downloaded, only installs.
   */
  async update(): Promise<void> {
    const state = this.#state;
    if (state.status === 'ready') return this.#install(state.version);
    if (state.status !== 'available') return;
    const { current, version } = state;
    this.#set({ current, status: 'downloading', version, percent: 0 });
    try {
      await this.#options.updater.downloadUpdate();
    } catch (error) {
      this.#set(
        isAccessError(error, { during: 'download' })
          ? {
              current,
              status: 'needs-token',
              refused: this.#options.hasToken(),
            }
          : { current, status: 'error', message: DOWNLOAD_FAILED },
      );
      return;
    }
    await this.#install(version);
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
