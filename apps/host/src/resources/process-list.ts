// The system's process list, for the memory and CPU of the programs the
// host started (#1088): agent runs, their tools and MCP servers, Git. Node
// has no API for other processes, so each system is read its own way:
// /proc on Linux, `ps` on macOS, and on Windows a PowerShell kept open
// while the numbers are watched, since starting one costs more CPU than
// the reading itself.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';

/** One process: its parent, memory and CPU time used since it started. */
export interface ProcessInfo {
  pid: number;
  ppid: number;
  memoryKb: number;
  cpuMs: number;
}

/** Every process, and the lister's own, which are not the host's programs. */
interface ProcessList {
  processes: ProcessInfo[];
  /** Processes the reading itself runs (`ps`, PowerShell). */
  own: number[];
}

export type ListProcesses = () => Promise<ProcessList>;

/** Most processes read: more than any computer runs. */
const MOST_PROCESSES = 20_000;
/** Longest a reading may take before it counts as failed. */
const READ_MS = 5_000;
/** How long Windows' PowerShell stays open after the last reading. */
const SHELL_IDLE_MS = 60_000;
/** How long readings stop after PowerShell could not start. */
const SHELL_RETRY_MS = 60_000;

const PAGE_KB = 4;
/** Linux's clock ticks a second for CPU times (`getconf CLK_TCK`). */
const TICKS_PER_SECOND = 100;

/** A process from `/proc/<pid>/stat`, or undefined when it is gone. */
export function parseProcStat(
  pid: number,
  text: string,
): ProcessInfo | undefined {
  // The name, in brackets, may hold spaces and brackets: read after the last.
  const after = text.slice(text.lastIndexOf(')') + 2).split(' ');
  const ppid = Number(after[1]);
  const ticks = Number(after[11]) + Number(after[12]);
  const pages = Number(after[21]);
  if (![ppid, ticks, pages].every(Number.isFinite)) return undefined;
  return {
    pid,
    ppid,
    memoryKb: pages * PAGE_KB,
    cpuMs: (ticks * 1000) / TICKS_PER_SECOND,
  };
}

async function listLinux(): Promise<ProcessList> {
  const pids = (await readdir('/proc'))
    .filter((name) => /^\d+$/.test(name))
    .slice(0, MOST_PROCESSES)
    .map(Number);
  const read = await Promise.all(
    pids.map(async (pid) => {
      try {
        return parseProcStat(pid, await readFile(`/proc/${pid}/stat`, 'utf8'));
      } catch {
        // It ended meanwhile.
        return undefined;
      }
    }),
  );
  return { processes: read.filter((each) => each !== undefined), own: [] };
}

/** `ps`'s CPU time: `[[dd-]hh:]mm:ss[.ss]`, in ms. */
export function parsePsTime(text: string): number {
  const [days, clock] = text.includes('-') ? text.split('-') : ['0', text];
  const parts = (clock ?? '').split(':').map(Number).reverse();
  const [seconds = 0, minutes = 0, hours = 0] = parts;
  return ((Number(days) * 24 + hours) * 3600 + minutes * 60 + seconds) * 1000;
}

/** Lines of `ps -A -o pid=,ppid=,rss=,time=`. */
export function parsePs(text: string): ProcessInfo[] {
  const found: ProcessInfo[] = [];
  for (const line of text.split('\n').slice(0, MOST_PROCESSES)) {
    const [pid, ppid, rss, time] = line.trim().split(/\s+/);
    const each = {
      pid: Number(pid),
      ppid: Number(ppid),
      memoryKb: Number(rss),
      cpuMs: parsePsTime(time ?? ''),
    };
    if (Object.values(each).every(Number.isFinite)) found.push(each);
  }
  return found;
}

function listMac(): Promise<ProcessList> {
  return new Promise((resolve, reject) => {
    const ps = execFile(
      'ps',
      ['-A', '-o', 'pid=,ppid=,rss=,time='],
      { timeout: READ_MS, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(new Error(`ps failed: ${error.message}`));
        else
          resolve({ processes: parsePs(stdout), own: ps.pid ? [ps.pid] : [] });
      },
    );
  });
}

/** Ends each reading's output, so the shell's answer is known to be whole. */
export const DONE = 'ariadne-processes-done';
export const WINDOWS_READ = `Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.WorkingSetSize) $($_.UserModeTime + $_.KernelModeTime)" }; "${DONE}"\n`;

/** Lines of the Windows reading: pid, parent, bytes, CPU in 100 ns. */
export function parseWindows(text: string): ProcessInfo[] {
  const found: ProcessInfo[] = [];
  for (const line of text.split(/\r?\n/).slice(0, MOST_PROCESSES)) {
    const [pid, ppid, bytes, hundredNs] = line.trim().split(' ');
    const each = {
      pid: Number(pid),
      ppid: Number(ppid),
      memoryKb: Number(bytes) / 1024,
      cpuMs: Number(hundredNs) / 10_000,
    };
    if (line.trim() && Object.values(each).every(Number.isFinite))
      found.push(each);
  }
  return found;
}

const POWERSHELL: Shell = {
  command: 'powershell.exe',
  args: ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', '-'],
};

/** The program that answers readings on its standard input. */
export interface Shell {
  command: string;
  args: string[];
}

/**
 * A PowerShell kept open between readings, closed when left idle. Callers
 * that ask while a reading runs share it, so slow readings never pile up.
 * After PowerShell fails to start, readings fail at once for a minute.
 */
export function windowsLister(
  { command, args }: Shell = POWERSHELL,
  { idleMs = SHELL_IDLE_MS, readMs = READ_MS, retryMs = SHELL_RETRY_MS } = {},
): ListProcesses {
  let shell: ChildProcess | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<ProcessList> | undefined;
  let brokenUntil = 0;

  const close = () => {
    shell?.kill();
    shell = undefined;
  };
  const open = (): ChildProcess => {
    const started = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    started.on('error', () => {
      brokenUntil = Date.now() + retryMs;
      if (shell === started) shell = undefined;
    });
    started.on('exit', () => {
      if (shell === started) shell = undefined;
    });
    started.stdin.on('error', () => {});
    started.stdout.on('error', () => {});
    // Never keeps the host from exiting.
    started.unref();
    return started;
  };

  const read = (): Promise<ProcessList> =>
    new Promise((resolve, reject) => {
      if (Date.now() < brokenUntil) {
        reject(new Error('PowerShell could not start'));
        return;
      }
      shell ??= open();
      const current = shell;
      let text = '';
      const fail = (why: string) => {
        finish();
        close();
        reject(new Error(why));
      };
      const timer = setTimeout(
        () => fail('The process list took too long'),
        readMs,
      );
      const onData = (chunk: Buffer) => {
        text += chunk.toString('utf8');
        if (text.length > 8 * 1024 * 1024)
          fail('The process list was too long');
        else if (text.includes(DONE)) {
          finish();
          resolve({
            processes: parseWindows(text.slice(0, text.indexOf(DONE))),
            own: current.pid ? [current.pid] : [],
          });
        }
      };
      const onEnd = () => fail('PowerShell stopped');
      const finish = () => {
        clearTimeout(timer);
        current.stdout?.off('data', onData);
        current.off('exit', onEnd);
        current.off('error', onEnd);
      };
      current.stdout?.on('data', onData);
      current.once('exit', onEnd);
      current.once('error', onEnd);
      current.stdin?.write(WINDOWS_READ);
    });

  return () => {
    clearTimeout(idle);
    running ??= read().finally(() => {
      running = undefined;
      idle = setTimeout(close, idleMs);
      idle.unref();
    });
    return running;
  };
}

/** The lister for this system, or undefined where there is none. */
export function processLister(
  platform: NodeJS.Platform = process.platform,
): ListProcesses | undefined {
  if (platform === 'linux') return listLinux;
  if (platform === 'darwin') return listMac;
  if (platform === 'win32') return windowsLister();
  return undefined;
}
