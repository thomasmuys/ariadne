import { execFile } from 'node:child_process';

/**
 * Stops a process and everything it started: an installer's `curl | bash`,
 * or `git clone` with its `git-remote-https` and `ssh`. On macOS and Linux
 * the process must have been started `detached`, so it leads its own group;
 * Windows has `taskkill /T`. `fallback` kills the process alone when the
 * tree can't be reached.
 */
export function killTree(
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
