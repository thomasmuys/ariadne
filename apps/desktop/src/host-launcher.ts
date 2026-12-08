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
import type { HostEndpoint } from './host-client.ts';

export interface HostLauncherOptions {
  /** Folder with the workspace and `host.json`. */
  dataDir: string;
  /** Path of the host's entry point (`apps/host/src/main.ts`). */
  hostEntry: string;
  /** Node binary that runs the host. The host needs Node 24, not Electron. */
  nodePath: string;
  /** Port for a host we start. Defaults to the host's own default. */
  port?: number;
  /** How long to wait for a started host to report ready. */
  readyTimeoutMs?: number;
}

/**
 * Finds a running host through `host.json`, or starts one as a child process.
 * If the child exits unexpectedly it is started again with the same token, so
 * a connected client only sees a short reconnect.
 */
export class HostLauncher {
  #options: HostLauncherOptions;
  #child: ChildProcess | undefined;
  #token: HostToken = randomBytes(32).toString('base64url');
  #starting: Promise<HostEndpoint> | undefined;
  #stopped = false;

  constructor(options: HostLauncherOptions) {
    this.#options = options;
  }

  /** True while the host we started is running. */
  get ownsHost(): boolean {
    return this.#child !== undefined && this.#child.exitCode === null;
  }

  /**
   * Returns where the host is, starting it if no running host answers.
   * Pass this as `HostClient`'s `endpoint`.
   */
  endpoint = async (): Promise<HostEndpoint> => {
    if (this.#stopped) throw new Error('Launcher stopped');
    const existing = readConnectionInfo(this.#options.dataDir);
    if (existing && (await canConnect(existing))) {
      return { url: existing.url, token: existing.token };
    }
    this.#starting ??= this.#start().finally(() => {
      this.#starting = undefined;
    });
    return this.#starting;
  };

  /** Asks a host we started to shut down, and waits for it to exit. */
  async stop(): Promise<void> {
    this.#stopped = true;
    const child = this.#child;
    this.#child = undefined;
    if (!child || child.exitCode !== null) return;
    const exited = new Promise<void>((resolve) =>
      child.once('exit', () => resolve()),
    );
    if (child.connected) child.send({ type: 'shutdown' });
    const timer = setTimeout(() => child.kill(), 5000);
    await exited;
    clearTimeout(timer);
  }

  #start(): Promise<HostEndpoint> {
    const {
      dataDir,
      hostEntry,
      nodePath,
      port,
      readyTimeoutMs = 15_000,
    } = this.#options;
    const child = fork(hostEntry, {
      execPath: nodePath,
      // The parent's own Node flags (Electron's or Vitest's) are not for the host.
      execArgv: [],
      env: {
        ...process.env,
        ARIADNE_DATA_DIR: dataDir,
        [HOST_TOKEN_ENV]: this.#token,
        ...(port === undefined ? {} : { ARIADNE_HOST_PORT: String(port) }),
      },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    this.#child = child;

    return new Promise<HostEndpoint>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('The host did not start in time'));
      }, readyTimeoutMs);
      child.once('message', (message) => {
        clearTimeout(timer);
        const url = (message as { type?: string; url?: unknown }).url;
        if (typeof url === 'string') resolve({ url, token: this.#token });
        else reject(new Error('The host sent an unexpected first message'));
      });
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        if (this.#child === child) this.#child = undefined;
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
