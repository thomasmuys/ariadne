import {
  CONNECTION_DEFAULT_NAMES,
  connectionHarness,
  isAddedConnection,
  type ConnectionId,
  type SignIn,
} from '@ariadne/contracts';
import { execFile } from 'node:child_process';
import { RpcError } from '../rpc.ts';
import { cleanOutput } from '../tool-install/install-run.ts';
import {
  signInFolderEnv,
  type ConnectionFinder,
  type Env,
} from './sign-in-folder.ts';
import { SignInRunner } from './sign-in-runner.ts';

/**
 * Signing a connection in and out from Settings, with the tool's own,
 * unmodified commands: `claude auth login --claudeai` (the Claude
 * subscription, never the API console) and `codex login` (ChatGPT). Each
 * opens the browser by itself, prints the page's address for when it
 * doesn't, and waits on this computer for the browser to come back, so no
 * terminal is needed. Ariadne starts it with the connection's sign-in
 * folder, passes on what it prints and a code the user pastes, and reads
 * nothing it keeps. Never an ACP `authenticate`, never an API key.
 */

/** The tools Ariadne signs in and out, as `SIGN_IN_HERE` names them. */
export type SignInTool = 'claude' | 'codex';

const SIGN_IN_ARGS: Record<SignInTool, string[]> = {
  claude: ['auth', 'login', '--claudeai'],
  codex: ['login'],
};

export const SIGN_OUT_ARGS: Record<SignInTool, string[]> = {
  claude: ['auth', 'logout'],
  codex: ['logout'],
};

/**
 * Longest a sign-out may take. Under the app's 10 seconds per call, so a
 * slow one answers with why instead of timing out in the window.
 */
export const SIGN_OUT_TIMEOUT_MS = 8_000;

/** How the host finds each tool: the real ones, or stand-ins in tests. */
export type SignInPrograms = Record<
  SignInTool,
  {
    path: () => Promise<string | undefined>;
    /** The host's environment for the tool, without API keys. */
    env: Env;
  }
>;

export interface SignInsOptions {
  programs: SignInPrograms;
  connections: ConnectionFinder;
  /** Gets every change to a running sign-in. */
  emit: (signIn: SignIn) => void;
  timeoutMs?: number;
}

/** The program and environment a connection's tool starts with. */
interface Started {
  tool: SignInTool;
  path: string;
  env: Env;
}

/** Each connection's running sign-in, at most one per connection. */
export class SignIns {
  readonly #options: SignInsOptions;
  readonly #runner: SignInRunner<ConnectionId>;

  constructor(options: SignInsOptions) {
    this.#options = options;
    this.#runner = new SignInRunner({
      emit: options.emit,
      timeoutMs: options.timeoutMs,
    });
  }

  /** Starts `id`'s sign-in, or answers with the one already running. */
  async start(id: ConnectionId): Promise<SignIn> {
    const running = this.#runner.current(id);
    if (running) return running;
    const { tool, path, env } = await this.#program(id);
    return this.#runner.start(id, {
      name: CONNECTION_DEFAULT_NAMES[tool],
      path,
      args: SIGN_IN_ARGS[tool],
      env,
      takesCode: tool === 'claude',
    });
  }

  /** Passes a code from the sign-in page on to `id`'s running sign-in. */
  code(id: ConnectionId, code: string): void {
    this.#runner.code(id, code);
  }

  /** Stops `id`'s running sign-in, if one runs. */
  stop(id: ConnectionId): void {
    this.#runner.stop(id);
  }

  /**
   * Signs `id` out with its tool's own command, after stopping a sign-in
   * that runs for it. Answers with why it failed, if it did.
   */
  async signOut(id: ConnectionId): Promise<void> {
    this.stop(id);
    const { tool, path, env } = await this.#program(id);
    const failure = await runSignOut(path, SIGN_OUT_ARGS[tool], env);
    if (failure)
      throw new RpcError(
        'bad_request',
        `${CONNECTION_DEFAULT_NAMES[tool]} could not sign out: ${failure}`,
      );
  }

  /** Stops every running sign-in: the host is closing. */
  close(): void {
    this.#runner.close();
  }

  /** The tool for `id`, found, with the connection's sign-in folder set. */
  async #program(id: ConnectionId): Promise<Started> {
    const harness = connectionHarness(id);
    if (harness !== 'claude' && harness !== 'codex')
      throw new RpcError(
        'bad_request',
        `Ariadne can't sign ${CONNECTION_DEFAULT_NAMES[harness]} in or out itself. Use the command in its row.`,
      );
    let overlay: Env = {};
    if (isAddedConnection(id)) {
      const added = this.#options.connections.find(id);
      if (!added)
        throw new RpcError('bad_request', 'That connection was removed.');
      overlay = signInFolderEnv(added.harness, added.folder);
    }
    const program = this.#options.programs[harness];
    const path = await program.path();
    if (!path)
      throw new RpcError(
        'bad_request',
        `${CONNECTION_DEFAULT_NAMES[harness]} is not installed on this computer.`,
      );
    return { tool: harness, path, env: { ...program.env, ...overlay } };
  }
}

/**
 * Runs a tool's own sign-out with `env`. Answers with why it failed, or
 * undefined once it worked.
 */
export function runSignOut(
  path: string,
  args: readonly string[],
  env: Env,
  timeoutMs = SIGN_OUT_TIMEOUT_MS,
): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      path,
      [...args],
      { env, timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return done(undefined);
        const said = cleanOutput(`${stderr}\n${stdout}`).trim();
        done(
          (error.killed ? 'it did not answer in time.' : said) || error.message,
        );
      },
    );
  });
}
