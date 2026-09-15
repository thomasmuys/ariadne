import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const executeFile = promisify(execFile);

async function terminate(child: ChildProcess, logs: string[]): Promise<void> {
  if (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  )
    return;
  if (process.platform === 'win32') {
    try {
      await executeFile(
        'taskkill.exe',
        ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, timeout: 5_000 },
      );
    } catch (error) {
      logs.push(`Process-tree cleanup failed: ${String(error)}\n`);
      child.kill();
    }
  } else child.kill();
}

interface InspectorResponse {
  readonly id?: number;
  readonly error?: { readonly message: string };
  readonly result?: {
    readonly exceptionDetails?: unknown;
    readonly result?: { readonly value?: unknown };
  };
}

/** The inspector is a test transport; it is never imported by the application. */
export class DesktopInspector {
  readonly process: ChildProcess;
  private readonly socket: WebSocket;
  readonly logs: string[];
  private sequence = 0;
  private readonly pending = new Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void }
  >();

  private constructor(
    process: ChildProcess,
    socket: WebSocket,
    logs: string[],
  ) {
    this.process = process;
    this.socket = socket;
    this.logs = logs;
    socket.addEventListener('message', (event: MessageEvent<string>) => {
      // Isolate the untyped JSON boundary. Only our local inspector sends replies.
      const response = JSON.parse(event.data) as InspectorResponse;
      if (response.id === undefined) return;
      const request = this.pending.get(response.id);
      if (!request) return;
      this.pending.delete(response.id);
      if (response.error || response.result?.exceptionDetails) {
        request.reject(new Error(JSON.stringify(response)));
      } else request.resolve(response.result?.result?.value);
    });
    socket.addEventListener('close', (event: CloseEvent) => {
      logs.push(
        `Inspector socket closed: ${JSON.stringify({
          time: Date.now(),
          monotonicMs: performance.now(),
          code: event.code,
          wasClean: event.wasClean,
        })}\n`,
      );
      for (const request of this.pending.values())
        request.reject(new Error('Desktop inspector closed'));
      this.pending.clear();
    });
  }

  static async launch(
    executable: string,
    entry: string | null,
    profile: string,
    logs: string[],
    options: { readonly cwd?: string } = {},
  ): Promise<DesktopInspector> {
    const env = { ...process.env };
    delete env.NODE_PATH;
    delete env.NODE_OPTIONS;
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(
      executable,
      [
        '--inspect=127.0.0.1:0',
        `--user-data-dir=${profile}`,
        ...(entry ? [entry] : []),
      ],
      // This is the visible application under test, not a background console.
      {
        windowsHide: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
        ...options,
      },
    );
    let url: string | undefined;
    let launchError: Error | undefined;
    child.on('error', (error) => {
      launchError = error;
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (data: Buffer) => {
        const line = data.toString();
        logs.push(line);
        url ??= /ws:\/\/127\.0\.0\.1:\d+\/[^\s]+/.exec(line)?.[0];
      });
    }
    const deadline = Date.now() + 20_000;
    while (!url) {
      if (launchError || child.exitCode !== null || Date.now() > deadline) {
        await terminate(child, logs);
        throw (
          launchError ?? new Error(`Inspector unavailable: ${logs.join('')}`)
        );
      }
      await delay(50);
    }
    const socket = new WebSocket(url);
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Inspector connection timed out'));
        }, 10_000);
        socket.addEventListener(
          'open',
          () => {
            clearTimeout(timeout);
            resolve();
          },
          { once: true },
        );
        socket.addEventListener(
          'error',
          () => {
            clearTimeout(timeout);
            reject(new Error('Inspector connection failed'));
          },
          { once: true },
        );
      });
    } catch (error) {
      socket.close();
      await terminate(child, logs);
      throw error;
    }
    return new DesktopInspector(child, socket, logs);
  }

  async evaluate(expression: string, timeoutMs = 20_000): Promise<unknown> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 20_000)
      throw new Error('Inspector deadline must be within 20 seconds');
    const id = ++this.sequence;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Inspector timed out: ${expression.slice(0, 100)}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.send(
        JSON.stringify({
          id,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    });
  }

  renderer(expression: string, timeoutMs = 20_000): Promise<unknown> {
    return this.evaluate(
      `globalThis.__smokeWindow.webContents.executeJavaScript(${JSON.stringify(expression)}, true)`,
      timeoutMs,
    );
  }

  /** Share the caller's existing startup deadline; attaching can precede CJS startup. */
  async initializeApplication(deadline: number): Promise<void> {
    if (!Number.isFinite(deadline))
      throw new Error('Invalid application startup deadline');
    const remaining = (): number => {
      if (this.process.exitCode !== null || this.process.signalCode !== null)
        throw new Error('Desktop exited before application readiness');
      const milliseconds = deadline - performance.now();
      if (milliseconds <= 0)
        throw new Error('Application startup deadline exceeded');
      return Math.min(milliseconds, 20_000);
    };
    for (;;) {
      const ready = await this.evaluate(
        'Boolean(process.mainModule && typeof process.mainModule.require === "function")',
        remaining(),
      );
      if (ready === true) break;
      if (ready !== false)
        throw new Error('Invalid application readiness response');
      await delay(Math.min(50, remaining()));
    }
    // Only absence is transient. Module loading and inspector errors propagate.
    await this.evaluate(
      "globalThis.__smokeElectron = process.mainModule.require('electron'); undefined",
      remaining(),
    );
  }

  /** Release the test transport so Node can finish a requested normal exit. */
  disconnect(): void {
    this.socket.close();
  }

  async close(): Promise<void> {
    const exited = (): boolean =>
      this.process.exitCode !== null || this.process.signalCode !== null;
    if (exited()) {
      this.socket.close();
      return;
    }
    if (this.socket.readyState === WebSocket.OPEN) {
      try {
        await this.evaluate('globalThis.__smokeElectron.app.quit(); undefined');
      } catch (error) {
        this.logs.push(`Inspector shutdown: ${String(error)}\n`);
      }
    }
    this.socket.close();
    const deadline = Date.now() + 5_000;
    while (!exited() && Date.now() < deadline) await delay(50);
    if (!exited()) await terminate(this.process, this.logs);
  }
}
