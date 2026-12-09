import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Rolling back a build that fails to start, kept free of Electron so it can
 * be tested.
 *
 * Before an update installs, the running build writes a trial record and
 * starts a watchdog (`rollback-watchdog.ts`) that lives outside the install
 * folder. The new build proves itself by opening its window and reaching a
 * host, and then removes the record. If it reports a failure, closes before
 * that, or never gets there, the watchdog runs the installer of the build that
 * worked, which puts it back and starts it. That build then says what
 * happened.
 */
export interface Trial {
  /** The build that worked, which a rollback reinstalls. */
  from: string;
  /** The build being tried. */
  to: string;
  /** The installer of `from`. */
  installer: string;
  /** When the update started (ms since the epoch). */
  startedAt: number;
  /** The new build's process, once it runs. */
  pid?: number;
  state: TrialState;
  /** Why the new build failed, in words for the user. */
  reason?: string;
}

/**
 * `installing`: the installer is replacing the app. `started`: the new build
 * runs and has not proven itself yet. `bad`: it reported a failure.
 * `rolled-back`: the watchdog reinstalled `from`. `rollback-failed`: the
 * watchdog could not.
 */
export type TrialState =
  'installing' | 'started' | 'bad' | 'rolled-back' | 'rollback-failed';

const STATES: readonly TrialState[] = [
  'installing',
  'started',
  'bad',
  'rolled-back',
  'rollback-failed',
];

/** Trial records are tiny; anything bigger is not ours. */
const MAX_TRIAL_BYTES = 8 * 1024;
const MAX_TEXT = 1024;

/** Reads the trial record, or undefined when there is none or it is unreadable. */
export function readTrial(file: string): Trial | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  if (text.length > MAX_TRIAL_BYTES) return undefined;
  try {
    return parseTrial(JSON.parse(text));
  } catch {
    return undefined;
  }
}

export function parseTrial(value: unknown): Trial | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const text = (key: string) => {
    const field = record[key];
    return typeof field === 'string' &&
      field.length > 0 &&
      field.length <= MAX_TEXT
      ? field
      : undefined;
  };
  const from = text('from');
  const to = text('to');
  const installer = text('installer');
  const { startedAt, pid, state } = record;
  if (!from || !to || !installer) return undefined;
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
    return undefined;
  }
  if (!STATES.includes(state as TrialState)) return undefined;
  const trial: Trial = {
    from,
    to,
    installer,
    startedAt,
    state: state as TrialState,
  };
  if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0) {
    trial.pid = pid;
  }
  const reason = text('reason');
  if (reason) trial.reason = reason;
  return trial;
}

/** Writes the record whole: a reader never sees half of it. */
export function writeTrial(file: string, trial: Trial): void {
  const partial = `${file}.${process.pid}.tmp`;
  writeFileSync(partial, JSON.stringify(trial));
  try {
    renameSync(partial, file);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

export function removeTrial(file: string): void {
  rmSync(file, { force: true });
}

/** What the watchdog needs from the system. */
export interface WatchdogSystem {
  read(): Trial | undefined;
  write(trial: Trial): void;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Whether the process is still running. */
  alive(pid: number): boolean;
  /**
   * Runs the installer silently and starts the app after it. Resolves once
   * the installer exits, to whether it succeeded.
   */
  install(installer: string): Promise<boolean>;
}

export interface WatchdogOptions {
  /** How long the new build gets to prove itself, from `startedAt`. */
  timeoutMs?: number;
  /** How long its process may be gone before that counts as a failure. */
  goneMs?: number;
  pollMs?: number;
}

export const WATCHDOG_TIMEOUT_MS = 5 * 60_000;
const GONE_MS = 10_000;
const POLL_MS = 1000;

export type WatchdogResult =
  /** The record went away: the new build started, or the update was called off. */
  'done' | 'rolled-back' | 'rollback-failed';

/**
 * Watches a trial until the new build proves itself or fails, and on failure
 * reinstalls the build that worked. Runs in its own process.
 */
export async function watchTrial(
  system: WatchdogSystem,
  options: WatchdogOptions = {},
): Promise<WatchdogResult> {
  const timeoutMs = options.timeoutMs ?? WATCHDOG_TIMEOUT_MS;
  const goneMs = options.goneMs ?? GONE_MS;
  const pollMs = options.pollMs ?? POLL_MS;
  let goneSince: { pid: number; at: number } | undefined;
  for (;;) {
    const trial = system.read();
    if (!trial) return 'done';
    // Another watchdog, or this one in an earlier run, already acted.
    if (trial.state === 'rolled-back' || trial.state === 'rollback-failed') {
      return 'done';
    }
    const now = system.now();
    let reason: string | undefined;
    if (trial.state === 'bad') {
      reason = trial.reason ?? 'it reported a problem';
    } else if (now - trial.startedAt > timeoutMs) {
      reason = 'it did not start in time';
    } else if (trial.pid !== undefined && !system.alive(trial.pid)) {
      // An app can restart itself, and then writes its new process here.
      if (goneSince?.pid !== trial.pid) goneSince = { pid: trial.pid, at: now };
      if (now - goneSince.at >= goneMs)
        reason = 'it closed before it was ready';
    } else {
      goneSince = undefined;
    }
    if (reason) return rollBack(system, trial, reason);
    await system.sleep(pollMs);
  }
}

async function rollBack(
  system: WatchdogSystem,
  seen: Trial,
  reason: string,
): Promise<WatchdogResult> {
  // The new build may have proven itself a moment ago.
  const trial = system.read();
  if (!trial || trial.to !== seen.to) return 'done';
  // Say why first: the installer starts the old build before it exits, and
  // that build reads this record (and removes it) as it starts.
  const bad: Trial = { ...trial, state: 'bad', reason: trial.reason ?? reason };
  try {
    system.write(bad);
  } catch {
    // Still roll back; the old build then cannot say why.
  }
  let installed: boolean;
  try {
    installed = await system.install(trial.installer);
  } catch {
    installed = false;
  }
  const state = installed ? 'rolled-back' : 'rollback-failed';
  // Once the old build has read the record, it is gone: leave it gone.
  const after = system.read();
  if (after && after.to === trial.to) {
    try {
      system.write({ ...bad, state });
    } catch {
      // Nothing else to do.
    }
  }
  return state;
}

/** What a build finds in the trial record when it starts. */
export type TrialStart =
  /** No update in progress. */
  | { kind: 'none' }
  /** This build is being tried: prove it, or report a failure. */
  | { kind: 'trial'; trial: Trial }
  /** An update to `to` failed and this build came back in its place. */
  | { kind: 'rolled-back'; trial: Trial };

/** Trials older than this are left over from a crash or a reboot. */
const STALE_MS = 24 * 60 * 60_000;

/**
 * Reads the trial record at a build's start and says what it means for this
 * build. A record for this build becomes `started` with this process; any
 * other record is finished and removed.
 */
export function beginTrial(options: {
  file: string;
  version: string;
  pid: number;
  now: number;
}): TrialStart {
  const { file, version } = options;
  const trial = readTrial(file);
  if (!trial) {
    removeTrial(file);
    return { kind: 'none' };
  }
  const fresh = options.now - trial.startedAt < STALE_MS;
  if (
    fresh &&
    trial.to === version &&
    (trial.state === 'installing' || trial.state === 'started')
  ) {
    const started: Trial = { ...trial, state: 'started', pid: options.pid };
    writeTrial(file, started);
    return { kind: 'trial', trial: started };
  }
  // This build failed and is started again while the watchdog puts the old
  // one back: leave the record to the watchdog.
  if (fresh && trial.to === version && trial.state === 'bad') {
    return { kind: 'none' };
  }
  // Anything else is over: a rollback this build came back from, an update
  // whose installer never ran (this is still the old build), or a record
  // from long ago. Removing it also stops a watchdog that still waits.
  removeTrial(file);
  if (
    fresh &&
    trial.to !== version &&
    (trial.state === 'rolled-back' || trial.state === 'bad')
  ) {
    return { kind: 'rolled-back', trial };
  }
  return { kind: 'none' };
}

/**
 * The trial of a build that just started: once the window has loaded and a
 * host answers, the build is good. A failure before that, or no success in
 * time, makes it bad.
 */
export class TrialGuard {
  readonly #file: string;
  readonly #trial: Trial;
  readonly #onGood: () => void;
  readonly #onBad: (reason: string) => void;
  #window = false;
  #host = false;
  #over = false;
  readonly #timer: NodeJS.Timeout;

  constructor(options: {
    file: string;
    trial: Trial;
    /** Called once the build has proven itself. */
    onGood(): void;
    /** Called after the record says bad: stop the host and quit. */
    onBad(reason: string): void;
    /** How long the build gets in this process. */
    deadlineMs?: number;
    /** Why it would miss the deadline, when known (the host's last error). */
    lastProblem?: () => string | undefined;
  }) {
    this.#file = options.file;
    this.#trial = options.trial;
    this.#onGood = options.onGood;
    this.#onBad = options.onBad;
    this.#timer = setTimeout(
      () => {
        const problem = options.lastProblem?.();
        this.fail(
          problem
            ? `it could not reach its background service (${problem})`
            : 'it did not start in time',
        );
      },
      options.deadlineMs ?? 3 * 60_000,
    );
  }

  get over(): boolean {
    return this.#over;
  }

  windowReady(): void {
    this.#window = true;
    this.#check();
  }

  hostReady(): void {
    this.#host = true;
    this.#check();
  }

  /** Reports the build as broken. Does nothing once the trial is over. */
  fail(reason: string): void {
    if (this.#over) return;
    this.#over = true;
    clearTimeout(this.#timer);
    try {
      // Only if the record is still this trial's: the watchdog may have
      // finished with it already.
      const current = readTrial(this.#file);
      if (current && current.to === this.#trial.to) {
        writeTrial(this.#file, {
          ...current,
          state: 'bad',
          reason: reason.slice(0, MAX_TEXT),
        });
      }
    } catch (error) {
      console.warn('[updates] could not report the failed start', error);
    }
    this.#onBad(reason);
  }

  #check(): void {
    if (this.#over || !this.#window || !this.#host) return;
    this.#over = true;
    clearTimeout(this.#timer);
    // The record going away tells the watchdog the update worked.
    removeTrial(this.#file);
    this.#onGood();
  }
}
