import { spawn } from 'node:child_process';

/**
 * Talking to an agent program over JSON-RPC 2.0, one JSON message per line
 * over its stdin and stdout: `codex app-server` (which leaves out the
 * `jsonrpc` field) and ACP agents such as Gemini CLI. The program answers
 * requests, sends notifications and asks requests of its own (approvals),
 * which the client answers.
 */

/** A running agent program, as lines in and out. Tests pass a stand-in. */
export interface LineChannel {
  write(line: string): void;
  /** Each line the program writes, without its line break. */
  onLine(listener: (line: string) => void): void;
  /** Settles once the program has exited, with the end of what it printed to stderr. */
  readonly exited: Promise<{ code: number | null; stderr: string }>;
  /** Ends its input, so it exits; kills it if it has not after a moment. */
  close(): void;
  kill(): void;
}

/** Where and how a program starts. */
export interface SpawnOptions {
  cwd: string;
  env: Record<string, string | undefined>;
}

/**
 * Longest line kept from the program; longer ones are dropped whole. Parsing a
 * line blocks the host, so this stays well under what memory allows.
 */
const MAX_LINE_CHARS = 4 * 1024 * 1024;
/** How much of stderr is kept, from the end, for an error message. */
const MAX_STDERR_CHARS = 2_000;
/** How long `close` waits for the program to exit before killing it. */
const CLOSE_WAIT_MS = 2_000;

/**
 * Splits text into lines, dropping any line longer than `MAX_LINE_CHARS`
 * rather than holding it all.
 */
export function lineSplitter(
  listener: (line: string) => void,
): (chunk: string) => void {
  let buffer = '';
  let skipping = false;
  return (chunk) => {
    let rest = chunk;
    for (;;) {
      const end = rest.indexOf('\n');
      if (end < 0) break;
      const line = buffer + rest.slice(0, end);
      rest = rest.slice(end + 1);
      buffer = '';
      if (skipping) skipping = false;
      else if (line.trim()) listener(line.replace(/\r$/, ''));
    }
    if (skipping) return;
    buffer += rest;
    if (buffer.length > MAX_LINE_CHARS) {
      buffer = '';
      skipping = true;
    }
  };
}

/** Starts a program that speaks in lines over stdin and stdout. */
export function spawnLines(
  command: string,
  args: string[],
  { cwd, env }: SpawnOptions,
): LineChannel {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  let stderr = '';
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-MAX_STDERR_CHARS);
  });
  // A program that exits early closes its input under a pending write.
  child.stdin.on('error', () => {});
  const exited = new Promise<{ code: number | null; stderr: string }>(
    (resolve) => {
      child.on('error', (error) => {
        stderr = error.message;
        resolve({ code: null, stderr });
      });
      child.on('close', (code) => resolve({ code, stderr }));
    },
  );
  let timer: NodeJS.Timeout | undefined;
  void exited.then(() => clearTimeout(timer));
  return {
    write: (line) => {
      if (child.stdin.writable) child.stdin.write(`${line}\n`);
    },
    onLine: (listener) => child.stdout.on('data', lineSplitter(listener)),
    exited,
    close: () => {
      child.stdin.end();
      timer ??= setTimeout(() => child.kill(), CLOSE_WAIT_MS);
    },
    kill: () => child.kill(),
  };
}

/** An error the program answered a request with. */
export class LineRpcError extends Error {
  readonly code: number | undefined;

  constructor(message: string, code: number | undefined) {
    super(message);
    this.name = 'LineRpcError';
    this.code = code;
  }
}

type Id = number | string;

interface Message {
  id?: Id;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

/** Longest detail kept from an error the program answered with. */
const MAX_DETAILS_CHARS = 500;

/**
 * The words of an error the program answered with, with the `details` some
 * programs (ACP agents) put in its `data`.
 */
function errorText(error: NonNullable<Message['error']>, name: string): string {
  const text = error.message ?? `${name} refused the request`;
  const { data } = error;
  const details =
    typeof data === 'object' && data !== null
      ? (data as Record<string, unknown>)['details']
      : undefined;
  return typeof details === 'string' && details.trim()
    ? `${text}: ${details.trim().slice(0, MAX_DETAILS_CHARS)}`
    : text;
}

function parse(line: string): Message | undefined {
  try {
    const message: unknown = JSON.parse(line);
    return typeof message === 'object' && message !== null
      ? message
      : undefined;
  } catch {
    return undefined;
  }
}

/** What the client does with messages the program starts. */
export interface LineRpcHandlers {
  notification(method: string, params: unknown): void;
  /** Answers a request from the program; a throw answers with an error. */
  request(method: string, params: unknown, id: Id): Promise<unknown>;
  /**
   * A handler threw while taking a message. Called instead of letting the
   * throw escape the program's output listener, which would end the host.
   */
  broken?(error: unknown): void;
}

/** How a program writes its messages. */
export interface LineRpcOptions {
  /** The program's name in errors, such as `Codex`. */
  name: string;
  /** Whether messages carry `"jsonrpc": "2.0"`; Codex leaves it out. */
  jsonrpc?: boolean;
}

/** A JSON-RPC connection to one program. */
export class LineRpc {
  readonly #channel: LineChannel;
  readonly #handlers: LineRpcHandlers;
  readonly #name: string;
  readonly #jsonrpc: boolean;
  readonly #waiting = new Map<
    Id,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();
  #next = 1;
  #exited = false;

  constructor(
    channel: LineChannel,
    handlers: LineRpcHandlers,
    options: LineRpcOptions,
  ) {
    this.#channel = channel;
    this.#handlers = handlers;
    this.#name = options.name;
    this.#jsonrpc = options.jsonrpc ?? false;
    channel.onLine((line) => this.#receive(line));
    void channel.exited.then(({ code }) => {
      this.#exited = true;
      for (const waiting of this.#waiting.values())
        waiting.reject(
          new LineRpcError(`${this.#name} exited (${code})`, undefined),
        );
      this.#waiting.clear();
    });
  }

  /** Sends a request and waits for its answer. */
  request<T>(method: string, params: unknown): Promise<T> {
    if (this.#exited)
      return Promise.reject(
        new LineRpcError(`${this.#name} has exited`, undefined),
      );
    const id = this.#next++;
    return new Promise<T>((resolve, reject) => {
      this.#waiting.set(id, {
        resolve: (result) => resolve(result as T),
        reject,
      });
      this.#send({ method, id, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.#send({ method, params });
  }

  #send(message: Record<string, unknown>): void {
    this.#channel.write(
      JSON.stringify(this.#jsonrpc ? { jsonrpc: '2.0', ...message } : message),
    );
  }

  #receive(line: string): void {
    const message = parse(line);
    if (!message) return;
    const { id, method } = message;
    if (method === undefined) {
      if (id === undefined) return;
      const waiting = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (message.error)
        waiting?.reject(
          new LineRpcError(
            errorText(message.error, this.#name),
            message.error.code,
          ),
        );
      else waiting?.resolve(message.result);
    } else if (id === undefined) {
      this.#safely(() => this.#handlers.notification(method, message.params));
    } else {
      this.#safely(() => this.#answer(id, method, message.params));
    }
  }

  #safely(take: () => void): void {
    try {
      take();
    } catch (error) {
      if (this.#handlers.broken) this.#handlers.broken(error);
      else console.error(`[host] ${this.#name} message failed`, error);
    }
  }

  #answer(id: Id, method: string, params: unknown): void {
    this.#handlers.request(method, params, id).then(
      (result) => this.#send({ id, result }),
      (error: unknown) =>
        this.#send({
          id,
          error: {
            code: -32601,
            message: error instanceof Error ? error.message : String(error),
          },
        }),
    );
  }
}
