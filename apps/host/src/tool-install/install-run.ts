import { MAX_INSTALL_LOG_CHARS } from '@ariadne/contracts';
import { execFile, spawn } from 'node:child_process';
import type { InstallCommand } from './install-plan.ts';
import { withPathFirst } from './install-probe.ts';

/**
 * Runs an installer and passes on what it prints, cleaned of terminal
 * codes, while it works. Its input is closed, so a question it would ask
 * ends it instead of waiting forever; on macOS and Linux it gets a session
 * of its own, so it has no terminal to ask on either.
 */

/** Longest an install may take; installers download tens of megabytes. */
export const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;

/** How an installer run ended. */
export interface InstallRun {
  /** The exit code; null when it was stopped or could not start. */
  code: number | null;
  /** Why it ended other than by exiting, in words for the user. */
  failure: string | undefined;
  /** The end of what it printed, cleaned. */
  log: string;
}

export interface RunOptions {
  env: Record<string, string | undefined>;
  /** Gets each cleaned piece of output as it comes. */
  onOutput: (text: string) => void;
  /** Stops the installer (the host is stopping). */
  signal: AbortSignal;
  timeoutMs?: number;
}

/** Starts `install` and answers when it ends; never rejects. */
export function runInstaller(
  install: InstallCommand,
  { env, onOutput, signal, timeoutMs = INSTALL_TIMEOUT_MS }: RunOptions,
): Promise<InstallRun> {
  return new Promise((resolve) => {
    let log = '';
    let failure: string | undefined;
    const unix = process.platform !== 'win32';
    const child = spawn(install.command, install.args, {
      env: withPathFirst(env, install.pathFirst),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: unix,
    });
    const stop = (why: string) => {
      failure ??= why;
      killTree(child.pid, unix, () => child.kill('SIGKILL'));
    };
    const timer = setTimeout(
      () =>
        stop('The installer took more than 10 minutes, so Ariadne stopped it.'),
      timeoutMs,
    );
    const onAbort = () => stop('Ariadne stopped the installer as it closed.');
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    const take = (chunk: Buffer) => {
      const text = cleanOutput(chunk.toString('utf8'));
      if (!text) return;
      log = (log + text).slice(-MAX_INSTALL_LOG_CHARS);
      onOutput(text);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    let ended = false;
    const end = (code: number | null) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve({ code, failure, log });
    };
    child.on('error', (error) => {
      failure ??= `The installer could not start: ${error.message}`;
      end(null);
    });
    child.on('close', (code) => end(code));
    // Something the installer started can keep its output open after it
    // exits; give that a moment, then end all the same.
    child.on('exit', (code) => {
      setTimeout(() => end(code), EXIT_GRACE_MS).unref();
    });
  });
}

/** How long after the installer exits its output may stay open. */
const EXIT_GRACE_MS = 3_000;

/**
 * Stops the installer and everything it started: `curl | bash` is three
 * processes, and Windows' installer starts the tool's own setup.
 */
function killTree(
  pid: number | undefined,
  unix: boolean,
  fallback: () => void,
): void {
  if (pid === undefined) return fallback();
  if (!unix) {
    execFile(
      'taskkill',
      ['/T', '/F', '/PID', String(pid)],
      { windowsHide: true },
      (error) => {
        if (error) fallback();
      },
    );
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It ended on its own in the meantime.
  }
}

/* eslint-disable no-control-regex -- terminal codes are control characters */
/** Colour, cursor and title codes. Each part is bounded, so it stays linear. */
const TERMINAL_CODES =
  /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]{0,200}(?:\x07|\x1b\\)?|\x1b[@-_]/g;
/** Control characters other than line ends and tabs. */
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f]/g;
/* eslint-enable no-control-regex -- only the two patterns above */

/**
 * Output as plain text: terminal colour and cursor codes taken out, a
 * carriage return (a progress bar redrawing its line) made a line end,
 * and other control characters dropped. Linear in the text's length.
 */
export function cleanOutput(text: string): string {
  return text
    .replace(TERMINAL_CODES, '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROLS, '')
    .replace(/\n{3,}/g, '\n\n');
}
