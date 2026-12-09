/**
 * The rollback watchdog: `node rollback-watchdog.mjs <trial file>`. The
 * build that starts an update runs it from outside the install folder, as its
 * own process, so the installer neither stops it nor needs its files. See
 * `update-rollback.ts`.
 */
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { readTrial, watchTrial, writeTrial } from './update-rollback.ts';

// Inherited from the app that started us; the installer passes our
// environment on to the app it starts, which would then run as plain Node.
delete process.env.ELECTRON_RUN_AS_NODE;

const file = process.argv[2];
if (!file) {
  console.error('usage: rollback-watchdog <trial file>');
  process.exit(2);
}
const log = (message: string) => {
  try {
    appendFileSync(`${file}.log`, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging is best effort.
  }
};

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, as someone we may not signal.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Runs an installer the way electron-updater does: silent, then start the app. */
function install(installer: string): Promise<boolean> {
  log(`reinstalling from ${installer}`);
  return new Promise((resolve) => {
    const child = spawn(installer, ['--updated', '/S', '--force-run'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    child.once('error', (error) => {
      log(`installer failed to start: ${error.message}`);
      resolve(false);
    });
    child.once('exit', (code) => {
      log(`installer exited with ${code}`);
      resolve(code === 0);
    });
  });
}

const result = await watchTrial({
  read: () => readTrial(file),
  write: (trial) => writeTrial(file, trial),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  alive,
  install,
});
log(`finished: ${result}`);
