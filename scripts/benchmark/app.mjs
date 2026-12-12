// Starting the app and its host for the benchmark, and talking to the host
// as a second client, the way an agent's change reaches the window.
import { clearTimeout, setTimeout } from 'node:timers';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

export const repo = path.resolve(import.meta.dirname, '../..');
const desktop = path.join(repo, 'apps/desktop');
const requireFromDesktop = createRequire(path.join(desktop, 'package.json'));
const requireFromHost = createRequire(
  path.join(repo, 'apps/host/package.json'),
);

/**
 * Playwright is not a dependency of the repository: it comes from the
 * folder `PLAYWRIGHT_FROM` names (a `node_modules` that holds it), else
 * npm's global modules, else the repository.
 */
function loadPlaywright() {
  const places = [process.env.PLAYWRIGHT_FROM, globalModules(), repo].filter(
    Boolean,
  );
  for (const place of places) {
    try {
      return createRequire(path.join(path.resolve(place), 'noop.js'))(
        'playwright',
      );
    } catch {
      // Not there: try the next place.
    }
  }
  throw new Error(
    'Playwright not found; set PLAYWRIGHT_FROM to a node_modules that has it',
  );
}

/** The machine's global `node_modules`, where Playwright usually is. */
function globalModules() {
  try {
    return execFileSync('npm', ['root', '-g']).toString().trim();
  } catch {
    return undefined;
  }
}

const { _electron } = loadPlaywright();
const electron = requireFromDesktop('electron');

/** The commit the app was built from, or `unknown` outside Git. */
export function commit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}

/**
 * Seeds the workspace into `dataDir` with the host's own stores and returns
 * what the benchmark needs to find (`SeededWorkspace`).
 */
export function seed(dataDir, foldersRoot) {
  const script = path.join(repo, 'apps/host/src/benchmark/seed-main.ts');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, dataDir, foldersRoot], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code !== 0) reject(new Error(`Seeding failed with code ${code}`));
      else resolve(JSON.parse(out.trim().split('\n').at(-1)));
    });
  });
}

/** The bundled host, as installed apps run it (`build.mjs --package`). */
const bundledHost = path.join(desktop, 'out/host');

/**
 * Builds the app with its bundled host, so start times are those of the
 * installed app: the host's sources take Node about a second longer to load.
 */
export function build() {
  execFileSync(process.execPath, ['build.mjs', '--package'], {
    cwd: desktop,
    stdio: 'inherit',
  });
}

/** Opens the app on `dataDir`; it starts a host unless one runs. */
export async function launch({ dataDir, profileDir }) {
  const app = await _electron.launch({
    executablePath: electron,
    args: [desktop, `--user-data-dir=${profileDir}`],
    env: {
      ...process.env,
      ARIADNE_DATA_DIR: dataDir,
      ARIADNE_MCP_PORT: '0',
      // The host as the installed app runs it, not its sources (#869).
      ARIADNE_BUNDLED_HOST: '1',
      // Closing the window keeps the app in the tray, as on Windows.
      ARIADNE_TRAY: '1',
    },
  });
  const window = await app.firstWindow();
  // A view that draws thousands of rows can hold the window for seconds.
  window.setDefaultTimeout(60_000);
  await window.setViewportSize({ width: 1280, height: 800 });
  return { app, window };
}

/** Longest wait for the app to save and quit. */
const QUIT_MS = 30_000;

/**
 * Quits the app as the user does and waits for its process to end. The
 * app stops the host it started; one started outside it keeps running.
 */
export async function quit(app) {
  const exited = new Promise((resolve) => app.process().once('exit', resolve));
  await app.evaluate(({ app: electronApp }) => electronApp.quit());
  const timer = new Promise((resolve) => setTimeout(resolve, QUIT_MS, 'late'));
  if ((await Promise.race([exited, timer])) === 'late') {
    app.process().kill('SIGKILL');
    await exited;
  }
}

/**
 * Starts a host outside the app, as one already running when the app
 * opens, and waits until it is listening. Returns its process id.
 */
export async function startHost(dataDir) {
  const file = path.join(dataDir, 'host.json');
  fs.rmSync(file, { force: true });
  const child = spawn(process.execPath, [path.join(bundledHost, 'main.mjs')], {
    env: {
      ...process.env,
      ARIADNE_DATA_DIR: dataDir,
      ARIADNE_MCP_PORT: '0',
      ARIADNE_MIGRATIONS_DIR: path.join(bundledHost, 'drizzle'),
    },
    stdio: 'ignore',
  });
  child.on('error', (error) => console.error('host:', error.message));
  for (let wait = 0; wait < 300; wait++) {
    if (fs.existsSync(file)) return child.pid;
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill('SIGKILL');
  throw new Error('The host did not start');
}

/** Where the running host listens, its token and its process id. */
export function hostInfo(dataDir) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'host.json'), 'utf8'));
}

/**
 * The host's resident memory in MB, with its folder index's worker process,
 * or undefined where /proc is missing.
 */
export function hostMemoryMb(pid) {
  const kb = (each) => {
    try {
      const status = fs.readFileSync(`/proc/${each}/status`, 'utf8');
      return Number(/VmRSS:\s+(\d+)/.exec(status)?.[1]);
    } catch {
      return undefined;
    }
  };
  const own = kb(pid);
  if (own === undefined || !Number.isFinite(own)) return undefined;
  // A child that ended meanwhile counts for nothing.
  const worker = childrenOf(pid).filter((each) =>
    listed(() => [fs.readFileSync(`/proc/${each}/cmdline`, 'utf8')])
      .join('')
      .includes('folder-index'),
  );
  const children = worker.reduce((sum, each) => sum + (kb(each) || 0), 0);
  return (own + children) / 1024;
}

/** The processes `pid` started, from any of its threads. */
function childrenOf(pid) {
  return listed(() => fs.readdirSync(`/proc/${pid}/task`)).flatMap((task) =>
    listed(() =>
      fs
        .readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8')
        .split(' ')
        .filter(Boolean)
        .map(Number),
    ),
  );
}

/** What `list` returns, or nothing when the process or thread is gone. */
function listed(list) {
  try {
    return list();
  } catch {
    return [];
  }
}

/** Stops the host the app left running, and waits until it is gone. */
export async function stopHost(pid) {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }
  for (let wait = 0; wait < 100; wait++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  process.kill(pid, 'SIGKILL');
}

/** Longest wait for the host's answer to the agent's call. */
const CALL_MS = 30_000;

/** A second RPC client of the host: it changes things as an agent would. */
export async function connectAgent({ url, token }) {
  const { WebSocket } = requireFromHost('ws');
  const socket = new WebSocket(url, ['ariadne.v1', `ariadne.token.${token}`]);
  socket.on('error', (error) => console.error('agent socket:', error.message));
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('close', () =>
      reject(new Error('The host closed the agent socket')),
    );
  });
  const waiting = new Map();
  socket.on('close', () => {
    for (const settle of waiting.values()) {
      settle({ error: { message: 'The host closed the agent socket' } });
    }
  });
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());
    if (message.type === 'event') return;
    waiting.get(message.id)?.(message);
  });
  let next = 0;
  return {
    call(method, params) {
      const id = String((next += 1));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () =>
            waiting.get(id)?.({
              error: { message: `${method} got no answer` },
            }),
          CALL_MS,
        );
        waiting.set(id, (message) => {
          clearTimeout(timer);
          waiting.delete(id);
          if ('error' in message) reject(new Error(message.error.message));
          else resolve(message.result);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => socket.close(),
  };
}

/**
 * The working set of the app's own processes in KB, by Electron's kind
 * (`Browser` for main, `Tab`, `GPU`, `Utility`); the host is not one.
 */
export async function processMemoryKb(app) {
  const metrics = await app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      kb: metric.memory.workingSetSize,
    })),
  );
  const byType = new Map();
  for (const { type, kb } of metrics)
    byType.set(type, (byType.get(type) ?? 0) + kb);
  return byType;
}

/** A line for each kind of process in `byType`, and their sum in MB. */
export function noteProcessMemory(report, byType, id, where) {
  let total = 0;
  for (const [type, kb] of [...byType].sort(([a], [b]) => a.localeCompare(b))) {
    report.note(
      `${id}.${type}`,
      `${type} process memory${where}`,
      kb / 1024,
      'MB',
    );
    total += kb;
  }
  return total / 1024;
}
