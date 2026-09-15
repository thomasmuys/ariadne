import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const executeFile = promisify(execFile);

export interface NativeProcessResult {
  readonly pid: number | null;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

/** A bounded owned process; there are no inspector ports or blanket process kills. */
export async function runNativeProcess(
  executable: string,
  args: string[],
  cwd: string,
  timeoutMs = 30_000,
): Promise<NativeProcessResult> {
  const env = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let timedOut = false;
  const limit = 1_000_000;
  child.stdout.on('data', (data: Buffer) => {
    stdout = (stdout + data.toString()).slice(-limit);
  });
  child.stderr.on('data', (data: Buffer) => {
    stderr = (stderr + data.toString()).slice(-limit);
  });
  return new Promise((resolveResult, reject) => {
    const timer = setTimeout(() => {
      timedOut = true;
      void (async () => {
        if (process.platform === 'win32' && child.pid !== undefined) {
          try {
            await executeFile(
              'taskkill.exe',
              ['/PID', String(child.pid), '/T', '/F'],
              { windowsHide: true, timeout: 5_000 },
            );
          } catch (error) {
            stderr += `\nOwned process cleanup: ${String(error)}`;
            child.kill();
          }
        } else child.kill('SIGKILL');
      })();
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      resolveResult({
        pid: child.pid ?? null,
        exitCode,
        signal,
        timedOut,
        stdout,
        stderr,
      });
    });
  });
}
