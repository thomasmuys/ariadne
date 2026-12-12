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
  /**
   * The new build's last sign of life (ms since the epoch): its start, then a
   * heartbeat while an older host finishes agent work.
   */
  aliveAt?: number;
  state: TrialState;
  /** Why the new build failed, in words for the user. */
  reason?: string;
  /**
   * The update started with no window open, in the tray: the new build, or
   * the one a rollback puts back, starts there too.
   */
  inTray?: boolean;
}

/**
 * `installing`: the installer is replacing the app. `started`: the new build
 * runs and has not proven itself yet. `paused`: the user quit it before then;
 * the trial goes on at its next start. `bad`: it reported a failure.
 * `rolled-back`: the watchdog reinstalled `from`. `rollback-failed`: the
 * watchdog could not.
 */
type TrialState =
  | 'installing'
  | 'started'
  | 'paused'
  | 'bad'
  | 'rolled-back'
  | 'rollback-failed';

const STATES: readonly TrialState[] = [
  'installing',
  'started',
  'paused',
  'bad',
  'rolled-back',
  'rollback-failed',
];

/** The trial record's name in the app's data folder. */
export const TRIAL_FILE = 'update-trial.json';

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
  const { startedAt, state } = record;
  if (!from || !to || !installer) return undefined;
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
    return undefined;
  }
  if (!STATES.includes(state as TrialState)) return undefined;
  return {
    from,
    to,
    installer,
    startedAt,
    state: state as TrialState,
    ...optionalFields(record, text('reason')),
  };
}

/** The fields a record may leave out, kept only when well formed. */
function optionalFields(
  { pid, aliveAt, inTray }: Record<string, unknown>,
  reason: string | undefined,
): Pick<Trial, 'pid' | 'aliveAt' | 'reason' | 'inTray'> {
  const fields: Pick<Trial, 'pid' | 'aliveAt' | 'reason' | 'inTray'> = {};
  if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0) {
    fields.pid = pid;
  }
  if (typeof aliveAt === 'number' && Number.isFinite(aliveAt)) {
    fields.aliveAt = aliveAt;
  }
  if (reason) fields.reason = reason;
  if (inTray === true) fields.inTray = true;
  return fields;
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
  /** How long the installer gets to start the new build, from `startedAt`. */
  installTimeoutMs?: number;
  /** How long the new build gets to prove itself, from its last sign of life. */
  timeoutMs?: number;
  /** How long its process may be gone before that counts as a failure. */
  goneMs?: number;
  pollMs?: number;
}

/** Past the app's own deadline (`TrialGuard`), so the app can say why first. */
const WATCHDOG_TIMEOUT_MS = 5 * 60_000;
const INSTALL_TIMEOUT_MS = 10 * 60_000;
/** Trials older than this are left over from a crash or a reboot. */
const STALE_MS = 24 * 60 * 60_000;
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
  const installTimeoutMs = options.installTimeoutMs ?? INSTALL_TIMEOUT_MS;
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
    // A trial nobody came back to (a build quit and never started again).
    if (now - trial.startedAt > STALE_MS) return 'done';
    let reason: string | undefined;
    if (trial.state === 'bad') {
      reason = trial.reason ?? 'it reported a problem';
    } else if (trial.state === 'installing') {
      if (now - trial.startedAt > installTimeoutMs) {
        reason = 'it did not start in time';
      }
    } else if (trial.state === 'started') {
      if (now - (trial.aliveAt ?? trial.startedAt) > timeoutMs) {
        reason = 'it did not start in time';
      } else if (trial.pid !== undefined && !system.alive(trial.pid)) {
        // An app can restart itself, and then writes its new process here.
        if (goneSince?.pid !== trial.pid) {
          goneSince = { pid: trial.pid, at: now };
        }
        if (now - goneSince.at >= goneMs) {
          reason = 'it closed before it was ready';
        }
      } else {
        goneSince = undefined;
      }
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
  if (trial?.to !== seen.to) return 'done';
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
  if (after?.to === trial.to) {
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
  const kind = trialKind(trial, version, options.now);
  if (kind === 'trial') {
    const started: Trial = {
      ...trial,
      state: 'started',
      pid: options.pid,
      aliveAt: options.now,
    };
    try {
      writeTrial(file, started);
    } catch (error) {
      // Unrecorded, the watchdog would take this build for one that never
      // started: call the trial off instead.
      console.warn('[updates] could not record the trial', error);
      removeTrial(file);
      return { kind: 'none' };
    }
    return { kind: 'trial', trial: started };
  }
  // This build failed and is started again while the watchdog puts the old
  // one back: leave the record to the watchdog.
  if (kind === 'failed') return { kind: 'none' };
  // Anything else is over: a rollback this build came back from, an update
  // whose installer never ran (this is still the old build), or a record
  // from long ago. Removing it also stops a watchdog that still waits.
  removeTrial(file);
  return kind === 'rolled-back'
    ? { kind: 'rolled-back', trial }
    : { kind: 'none' };
}

/**
 * What a trial record means to the build `version` starting at `now`:
 * `trial`, this build is on trial; `failed`, this build failed it and the
 * watchdog is putting the old one back; `rolled-back`, this is the build
 * the watchdog put back; `over`, nothing that concerns this start.
 */
export function trialKind(
  trial: Trial,
  version: string,
  now: number,
): 'trial' | 'failed' | 'rolled-back' | 'over' {
  if (now - trial.startedAt >= STALE_MS) return 'over';
  if (trial.to === version) {
    if (
      trial.state === 'installing' ||
      trial.state === 'started' ||
      trial.state === 'paused'
    )
      return 'trial';
    if (trial.state === 'bad') return 'failed';
    return 'over';
  }
  return trial.state === 'rolled-back' || trial.state === 'bad'
    ? 'rolled-back'
    : 'over';
}

/** Which host the build on trial reaches. */
export type TrialHost =
  /** Its own: the build has proven it can start one. */
  | 'own'
  /** An older build's, still finishing agent work: wait for it. */
  | 'older'
  | 'none';

const HEARTBEAT_MS = 60_000;
const DEADLINE_MS = 3 * 60_000;

/**
 * The trial of a build that just started: once the window has loaded and its
 * own host answers, the build is good. A failure before that, or no success
 * in time, makes it bad. While an older host finishes agent work, the build
 * waits for it without a deadline and tells the watchdog it is alive.
 */
export class TrialGuard {
  readonly #file: string;
  readonly #trial: Trial;
  readonly #onGood: () => void;
  readonly #onBad: (reason: string) => void;
  readonly #deadlineMs: number;
  readonly #lastProblem: (() => string | undefined) | undefined;
  readonly #now: () => number;
  #window = false;
  #host: TrialHost = 'none';
  #over = false;
  #deadline: NodeJS.Timeout | undefined;
  #heartbeat: NodeJS.Timeout | undefined;

  constructor(options: {
    file: string;
    trial: Trial;
    /** Called once the build has proven itself. */
    onGood: () => void;
    /** Called after the record says bad: stop the host and quit. */
    onBad: (reason: string) => void;
    /** How long the build gets in this process. */
    deadlineMs?: number;
    /** Why it would miss the deadline, when known (the host's last error). */
    lastProblem?: () => string | undefined;
    now?: () => number;
  }) {
    this.#file = options.file;
    this.#trial = options.trial;
    this.#onGood = options.onGood;
    this.#onBad = options.onBad;
    this.#deadlineMs = options.deadlineMs ?? DEADLINE_MS;
    this.#lastProblem = options.lastProblem;
    this.#now = options.now ?? Date.now;
    this.#startDeadline();
  }

  get over(): boolean {
    return this.#over;
  }

  windowReady(): void {
    this.#window = true;
    this.#check();
  }

  /** The host the build reaches changed. */
  host(host: TrialHost): void {
    if (this.#over || host === this.#host) return;
    const was = this.#host;
    this.#host = host;
    if (host === 'older') {
      clearTimeout(this.#deadline);
      this.#deadline = undefined;
      this.#beat();
      this.#heartbeat = setInterval(() => this.#beat(), HEARTBEAT_MS);
    } else if (was === 'older') {
      clearInterval(this.#heartbeat);
      this.#heartbeat = undefined;
      // The older host is done: its own must start now, in the usual time.
      this.#beat();
      this.#startDeadline();
    }
    this.#check();
  }

  /** Reports the build as broken. Does nothing once the trial is over. */
  fail(reason: string): void {
    if (!this.#end()) return;
    this.#update({ state: 'bad', reason: reason.slice(0, MAX_TEXT) });
    this.#onBad(reason);
  }

  /**
   * The user quit before the trial ended: the trial goes on at the next
   * start, and the watchdog waits instead of taking the quit for a crash.
   */
  pause(): void {
    if (!this.#end()) return;
    this.#update({ state: 'paused' }, { dropPid: true });
  }

  #check(): void {
    if (!this.#window || this.#host !== 'own' || !this.#end()) return;
    // The record going away tells the watchdog the update worked.
    removeTrial(this.#file);
    this.#onGood();
  }

  /** Ends the trial; false if it already was. */
  #end(): boolean {
    if (this.#over) return false;
    this.#over = true;
    clearTimeout(this.#deadline);
    clearInterval(this.#heartbeat);
    return true;
  }

  #startDeadline(): void {
    clearTimeout(this.#deadline);
    this.#deadline = setTimeout(() => {
      const problem = this.#lastProblem?.();
      this.fail(
        problem
          ? `it could not reach its background service (${problem})`
          : 'it did not start in time',
      );
    }, this.#deadlineMs);
  }

  #beat(): void {
    this.#update({ aliveAt: this.#now() });
  }

  /**
   * Changes the record, only while it is still this trial's: the watchdog
   * may have finished with it already.
   */
  #update(patch: Partial<Trial>, { dropPid = false } = {}): void {
    try {
      const current = readTrial(this.#file);
      if (current?.to !== this.#trial.to) return;
      if (current.state !== 'started') return;
      const next: Trial = { ...current, ...patch };
      if (dropPid) delete next.pid;
      writeTrial(this.#file, next);
    } catch (error) {
      console.warn('[updates] could not update the trial record', error);
    }
  }
}

/** A failed update the user should keep hearing about. */
export interface Rollback {
  /** The build that failed to start. */
  version: string;
  reason: string;
}

/** Remembers a rollback, so the app keeps saying why it is on an older build. */
export function rememberRollback(file: string, rollback: Rollback): void {
  try {
    writeFileSync(file, JSON.stringify(rollback));
  } catch (error) {
    console.warn('[updates] could not remember the rollback', error);
  }
}

/**
 * The remembered rollback, while `current` is still older than the build that
 * failed. Forgets it once a build at least as new runs.
 */
export function recallRollback(
  file: string,
  isOlder: (version: string, than: string) => boolean,
  current: string,
): Rollback | undefined {
  let value: unknown;
  try {
    const text = readFileSync(file, 'utf8');
    value = text.length <= MAX_TRIAL_BYTES ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
  const { version, reason } = (value ?? {}) as Record<string, unknown>;
  if (
    typeof version === 'string' &&
    typeof reason === 'string' &&
    version.length <= MAX_TEXT &&
    reason.length <= MAX_TEXT &&
    isOlder(current, version)
  ) {
    return { version, reason };
  }
  rmSync(file, { force: true });
  return undefined;
}
