import {
  HOST_CONNECTION_FILE,
  HOST_TOKEN_ENV,
  HostConnectionInfo,
  hostSubprotocols,
  type HostToken,
} from '@ariadne/contracts';
import { fork, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { messageText, type HostEndpoint } from './host-client.ts';

export interface HostLauncherOptions {
  /** Folder with the workspace and `host.json`. */
  dataDir: string;
  /** Path of the host's entry point (`apps/host/src/main.ts`). */
  hostEntry: string;
  /** Binary that runs the host: Node 24, or Electron itself in Node mode. */
  nodePath: string;
  /** Extra environment for the host, such as `ELECTRON_RUN_AS_NODE`. */
  env?: Record<string, string>;
  /** Port for a host we start. Defaults to the host's own default. */
  port?: number;
  /** How long to wait for a started host to report ready. */
  readyTimeoutMs?: number;
  /** How long a host that seems hung gets to answer a fresh health call. */
  probeTimeoutMs?: number;
  /** How long `stop` waits for the host to exit before killing it. */
  stopTimeoutMs?: number;
  /** Where a started host's output and crash reports go. Tests drop them. */
  hostOutput?: 'inherit' | 'ignore';
  /**
   * Called before each start, once no other host answers. What it returns
   * replaces `hostEntry`, `nodePath` and `env` for that start. Packaged
   * builds use it to run the host from a copy outside the install folder.
   * If hosts started that way fail to start twice in a row, the launcher
   * falls back to `hostEntry`, `nodePath` and `env` for good.
   */
  runtime?: () => Promise<HostRuntime>;
}

/** How to start one host. */
export interface HostRuntime {
  hostEntry: string;
  nodePath: string;
  env?: Record<string, string>;
  /**
   * Whether the host may outlive the app when it is handed over (see
   * `handOver`): it then runs as its own process tree, not as one the
   * system stops together with the app.
   */
  canOutliveApp?: boolean;
}

/** After this many starts in a row that never reached ready, stop forking for a while. */
const MAX_FAILED_STARTS = 3;
const FAILED_START_COOLDOWN_MS = 30_000;

/** Failed starts from `runtime()` in a row, after which the host runs in place. */
const MAX_RUNTIME_FAILURES = 2;

/** Restarts of a hung host within the window, after which we stop trying. */
const MAX_HANG_RESTARTS = 3;
const HANG_RESTART_WINDOW_MS = 10 * 60_000;

/**
 * Finds a running host through `host.json`, or starts one as a child process.
 * If our child exits, the client's next reconnect calls `endpoint()` again,
 * which starts a new child with the same token, so the client only sees a
 * short reconnect.
 */
export class HostLauncher {
  #options: HostLauncherOptions;
  #child: ChildProcess | undefined;
  #token: HostToken = randomBytes(32).toString('base64url');
  #starting: Promise<HostEndpoint> | undefined;
  #childEndpoint: HostEndpoint | undefined;
  #failedStarts = 0;
  #lastStartError: Error | undefined;
  #lastFailureAt = 0;
  #stopped = false;
  #checking: Promise<boolean> | undefined;
  #hangRestarts: number[] = [];
  #childCanOutlive = false;
  #runtimeFailures = 0;

  constructor(options: HostLauncherOptions) {
    this.#options = options;
  }

  /** True while the host we started is running. */
  get ownsHost(): boolean {
    const child = this.#child;
    return child !== undefined && !hasExited(child);
  }

  /** A call, so a check after `await` sees `stop()` (see docs/lessons.md). */
  #throwIfStopped(): void {
    if (this.#stopped) throw new Error('Launcher stopped');
  }

  /**
   * Returns where the host is, starting it if no running host answers.
   * Pass this as `HostClient`'s `endpoint`.
   */
  endpoint = async (): Promise<HostEndpoint> => {
    this.#throwIfStopped();
    // A hung child is being checked or replaced: wait, or we hand it out again.
    if (this.#checking) await this.#checking;
    this.#throwIfStopped();
    // Our own child is still running: never start a second one.
    if (this.ownsHost && this.#childEndpoint) return this.#childEndpoint;
    if (this.#starting) return this.#starting;

    const existing = readConnectionInfo(this.#options.dataDir);
    if (existing && (await canConnect(existing))) {
      return { url: existing.url, token: existing.token };
    }
    this.#throwIfStopped();
    if (this.ownsHost && this.#childEndpoint) return this.#childEndpoint;

    if (
      this.#failedStarts >= MAX_FAILED_STARTS &&
      Date.now() - this.#lastFailureAt < FAILED_START_COOLDOWN_MS
    ) {
      throw new Error(
        `The host failed to start ${this.#failedStarts} times: ${this.#lastStartError?.message ?? 'unknown error'}`,
      );
    }

    this.#starting ??= this.#start()
      .then(
        (endpoint) => {
          this.#failedStarts = 0;
          return endpoint;
        },
        (error: unknown) => {
          this.#failedStarts += 1;
          this.#lastFailureAt = Date.now();
          this.#lastStartError =
            error instanceof Error ? error : new Error(String(error));
          throw this.#lastStartError;
        },
      )
      .finally(() => {
        this.#starting = undefined;
      });
    return this.#starting;
  };

  /**
   * Called when the host at `endpoint` stopped answering. If it is our own
   * child and a fresh health call gets no answer either, the child is killed,
   * so the next `endpoint()` starts a new one. A host someone else started is
   * left alone. Resolves to whether the host is being replaced.
   */
  reportUnresponsive(endpoint: HostEndpoint): Promise<boolean> {
    const child = this.#child;
    if (
      this.#stopped ||
      !child ||
      !this.ownsHost ||
      this.#childEndpoint?.url !== endpoint.url
    ) {
      return Promise.resolve(false);
    }
    this.#checking ??= (async () => {
      // A laptop waking from sleep misses pings too; only a host that still
      // does not answer is hung.
      // A busy host gets as long as any call would.
      const probeMs = this.#options.probeTimeoutMs ?? 10_000;
      if (await answersHealth(endpoint, probeMs)) return false;
      if (this.#child !== child) return false;
      // A host that hangs again right after each start would otherwise be
      // killed forever, losing work each time.
      const now = Date.now();
      this.#hangRestarts = this.#hangRestarts.filter(
        (at) => now - at < HANG_RESTART_WINDOW_MS,
      );
      if (this.#hangRestarts.length >= MAX_HANG_RESTARTS) {
        console.error(
          `[launcher] the host hung ${MAX_HANG_RESTARTS} times in a row; not restarting it again`,
        );
        return false;
      }
      this.#hangRestarts.push(now);
      console.warn('[launcher] the host stopped answering; restarting it');
      this.#child = undefined;
      this.#childEndpoint = undefined;
      await killAndWait(child);
      return true;
    })().finally(() => {
      this.#checking = undefined;
    });
    return this.#checking;
  }

  /**
   * Before an update: lets the host we started keep running after the app
   * quits, and stop on its own once no agent work is in progress. Resolves to
   * false when there is no such host or it did not agree; call `stop()` then.
   */
  async handOver(timeoutMs = 3000): Promise<boolean> {
    const child = this.#child;
    if (
      this.#stopped ||
      !child ||
      !this.ownsHost ||
      !this.#childCanOutlive ||
      !child.connected
    ) {
      return false;
    }
    let timer: NodeJS.Timeout | undefined;
    let onMessage: ((message: unknown) => void) | undefined;
    const agreed = await new Promise<boolean>((resolve) => {
      onMessage = (message) => {
        if ((message as { type?: unknown }).type === 'stopping-when-idle') {
          resolve(true);
        }
      };
      child.on('message', onMessage);
      child.once('exit', () => resolve(false));
      timer = setTimeout(() => resolve(false), timeoutMs);
      child.send({ type: 'stop-when-idle' }, (error) => {
        if (error) resolve(false);
      });
    });
    clearTimeout(timer);
    if (onMessage) child.off('message', onMessage);
    if (!agreed || this.#child !== child) return false;
    this.#stopped = true;
    this.#child = undefined;
    this.#childEndpoint = undefined;
    // From here on the host stops on its own; the app no longer waits for it.
    if (isConnected(child)) child.disconnect();
    child.unref();
    return true;
  }

  /** Asks a host we started to shut down, and waits for it to exit. */
  async stop(): Promise<void> {
    this.#stopped = true;
    const child = this.#child;
    this.#child = undefined;
    this.#childEndpoint = undefined;
    if (!child || hasExited(child)) return;
    const exited = new Promise<void>((resolve) =>
      child.once('exit', () => resolve()),
    );
    if (child.connected) child.send({ type: 'shutdown' });
    let timer: NodeJS.Timeout | undefined;
    const graceful = await Promise.race([
      exited.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(
          () => resolve(false),
          this.#options.stopTimeoutMs ?? 5000,
        );
      }),
    ]);
    clearTimeout(timer);
    // A hung host never reads the message and never runs its SIGTERM handler.
    if (!graceful) await killAndWait(child);
  }

  async #start(): Promise<HostEndpoint> {
    this.#throwIfStopped();
    const { runtime } = this.#options;
    if (!runtime || this.#runtimeFailures >= MAX_RUNTIME_FAILURES) {
      return this.#fork(this.#options);
    }
    const chosen = await runtime();
    try {
      const endpoint = await this.#fork(chosen);
      this.#runtimeFailures = 0;
      return endpoint;
    } catch (error) {
      // One failure can be passing (a port still held by the old host, a
      // virus scan of the new copy); the next start tries the copy again.
      if (++this.#runtimeFailures >= MAX_RUNTIME_FAILURES) {
        console.error(
          '[launcher] the host keeps failing to start from its copy; running it in place, so updates will stop agent runs',
          error,
        );
      }
      throw error;
    }
  }

  #fork(runtime: HostRuntime): Promise<HostEndpoint> {
    if (this.#stopped) return Promise.reject(new Error('Launcher stopped'));
    const {
      dataDir,
      port,
      readyTimeoutMs = 15_000,
      hostOutput = 'inherit',
    } = this.#options;
    const canOutlive = runtime.canOutliveApp === true;
    const child = fork(runtime.hostEntry, {
      execPath: runtime.nodePath,
      // The parent's own Node flags (Electron's or Vitest's) are not for the host.
      execArgv: [],
      env: {
        ...process.env,
        ...runtime.env,
        ARIADNE_DATA_DIR: dataDir,
        [HOST_TOKEN_ENV]: this.#token,
        ...(port === undefined ? {} : { ARIADNE_HOST_PORT: String(port) }),
      },
      stdio: ['ignore', hostOutput, hostOutput, 'ipc'],
      // On Windows a child that is not detached is stopped with the app. The
      // host still stops when the app goes away, through IPC `disconnect`,
      // unless it was handed over.
      detached: canOutlive,
      windowsHide: true,
    });
    this.#child = child;
    this.#childCanOutlive = canOutlive;

    return new Promise<HostEndpoint>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('The host did not start in time'));
      }, readyTimeoutMs);
      const onMessage = (message: unknown) => {
        const { type, url } = message as { type?: unknown; url?: unknown };
        // Other messages (a hand-over's answer) are not about starting.
        if (type !== 'ready') return;
        child.off('message', onMessage);
        clearTimeout(timer);
        if (typeof url === 'string') {
          const endpoint = { url, token: this.#token };
          if (this.#child === child) this.#childEndpoint = endpoint;
          resolve(endpoint);
        } else reject(new Error('The host sent an unexpected first message'));
      };
      child.on('message', onMessage);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        if (this.#child === child) {
          this.#child = undefined;
          this.#childEndpoint = undefined;
        }
        reject(new Error(`The host exited with code ${code}`));
      });
    });
  }
}

function readConnectionInfo(dataDir: string): HostConnectionInfo | undefined {
  try {
    const parsed = HostConnectionInfo.safeParse(
      JSON.parse(readFileSync(join(dataDir, HOST_CONNECTION_FILE), 'utf8')),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/* Calls, so a check after `await` sees the change (see docs/lessons.md). */
function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function isConnected(child: ChildProcess): boolean {
  return child.connected;
}

/** Kills a child that no longer listens, and waits until it is gone. */
async function killAndWait(child: ChildProcess): Promise<void> {
  if (hasExited(child)) return;
  const exited = new Promise<void>((resolve) =>
    child.once('exit', () => resolve()),
  );
  // A hung event loop never runs a SIGTERM handler.
  child.kill('SIGKILL');
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    exited,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 5000);
    }),
  ]);
  clearTimeout(timer);
  if (!hasExited(child)) {
    console.error(`[launcher] host process ${child.pid} did not exit`);
  }
}

/** Opens a new connection and checks that the host answers `health` in time. */
function answersHealth(
  endpoint: HostEndpoint,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new WebSocket(
      endpoint.url,
      hostSubprotocols(endpoint.token),
    );
    const done = (answered: boolean) => {
      clearTimeout(timer);
      socket.terminate();
      resolve(answered);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    socket.once('open', () =>
      socket.send(JSON.stringify({ id: 'probe', method: 'health' })),
    );
    socket.on('message', (data) => {
      try {
        const reply = JSON.parse(messageText(data)) as { id?: unknown };
        if (reply.id === 'probe') done(true);
      } catch {
        // Not the answer we wait for.
      }
    });
    socket.once('error', () => done(false));
  });
}

/** Checks that a host answers at this address with this token. */
function canConnect(info: HostConnectionInfo): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new WebSocket(info.url, hostSubprotocols(info.token));
    const timer = setTimeout(() => {
      socket.terminate();
      resolve(false);
    }, 2000);
    socket.once('open', () => {
      clearTimeout(timer);
      socket.close();
      resolve(true);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}
