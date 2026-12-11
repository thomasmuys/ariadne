import {
  CONNECTION_DEFAULT_NAMES,
  connectionHarness,
  isAddedConnection,
  MAX_SIGN_IN_TEXT_CHARS,
  MAX_SIGN_IN_URL_CHARS,
  SignIn,
  type ConnectionId,
} from '@ariadne/contracts';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { RpcError } from '../rpc.ts';
import { cleanOutput } from '../tool-install/install-run.ts';
import {
  signInFolderEnv,
  type ConnectionFinder,
  type Env,
} from './sign-in-folder.ts';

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

/** Longest a sign-in may wait for the browser before Ariadne stops it. */
export const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * Longest a sign-out may take. Under the app's 10 seconds per call, so a
 * slow one answers with why instead of timing out in the window.
 */
export const SIGN_OUT_TIMEOUT_MS = 8_000;
/** How long a stopped tool has to end before it is killed. */
const KILL_GRACE_MS = 3_000;
/** How long after the tool exits its output may stay open. */
const EXIT_GRACE_MS = 2_000;
/** How much of the start of the output is searched for the page address. */
const MAX_SEARCHED_CHARS = 16_000;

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

interface Session {
  child: ChildProcess;
  signIn: SignIn;
  /** The start of the output, where the page address is looked for. */
  searched: string;
  /** Set once the user or Ariadne stopped it. */
  stopped: string | undefined;
}

/** Each connection's running sign-in, at most one per connection. */
export class SignIns {
  readonly #options: SignInsOptions;
  readonly #running = new Map<ConnectionId, Session>();

  constructor(options: SignInsOptions) {
    this.#options = options;
  }

  /**
   * Starts `id`'s sign-in, or answers with the one already running. The
   * tool's input stays open: Claude Code ends at once when it closes, and
   * reads a pasted code from it.
   */
  async start(id: ConnectionId): Promise<SignIn> {
    const running = this.#running.get(id);
    if (running) return running.signIn;
    const { tool, path, env } = await this.#program(id);
    // Another call may have started it while the program was looked for.
    const raced = this.#running.get(id);
    if (raced) return raced.signIn;
    const child = spawn(path, SIGN_IN_ARGS[tool], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const session: Session = {
      child,
      signIn: {
        id,
        state: 'waiting',
        url: null,
        text: '',
        takesCode: tool === 'claude',
      },
      searched: '',
      stopped: undefined,
    };
    this.#running.set(id, session);
    const timer = setTimeout(
      () =>
        this.#stop(
          session,
          'The sign-in waited more than 10 minutes, so Ariadne stopped it. Sign in again when you are ready.',
        ),
      this.#options.timeoutMs ?? SIGN_IN_TIMEOUT_MS,
    );
    timer.unref();
    const take = (chunk: Buffer) => this.#output(session, chunk);
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    // Writing a code to a tool that just ended fails here, not in `code`.
    child.stdin.on('error', () => undefined);
    let ended = false;
    const end = (code: number | null, failure?: string) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (this.#running.get(id) === session) this.#running.delete(id);
      // A stopped sign-in already said so; a new one may run by now.
      if (session.stopped !== undefined) return;
      const { signIn } = session;
      this.#options.emit({
        ...signIn,
        state: code === 0 ? 'done' : 'failed',
        text: failure
          ? lastChars(`${signIn.text}\n${failure}`.trim())
          : signIn.text,
      });
    };
    child.on('error', (error) =>
      end(
        null,
        `${CONNECTION_DEFAULT_NAMES[tool]} could not start: ${error.message}`,
      ),
    );
    child.on('close', (code) => end(code));
    // Something the tool started can keep its output open after it exits.
    child.on('exit', (code) => {
      setTimeout(() => end(code), EXIT_GRACE_MS).unref();
    });
    return session.signIn;
  }

  /** Passes a code from the sign-in page on to `id`'s running sign-in. */
  code(id: ConnectionId, code: string): void {
    const session = this.#running.get(id);
    if (!session?.signIn.takesCode)
      throw new RpcError(
        'bad_request',
        'That sign-in has ended. Sign in again to get a new code.',
      );
    session.child.stdin?.write(`${code}\n`);
  }

  /** Stops `id`'s running sign-in, if one runs. */
  stop(id: ConnectionId): void {
    const session = this.#running.get(id);
    if (session) this.#stop(session, 'Sign-in stopped.');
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
    for (const session of this.#running.values())
      this.#stop(session, 'Ariadne stopped the sign-in as it closed.');
  }

  /**
   * Stops a sign-in and says so at once, so a new one for the same
   * connection may start right away without a late word from this one. A
   * tool that ignores the request is killed after a moment: it may hold
   * the loopback port the next sign-in needs.
   */
  #stop(session: Session, why: string): void {
    if (session.stopped !== undefined) return;
    session.stopped = why;
    const { signIn, child } = session;
    if (this.#running.get(signIn.id) === session)
      this.#running.delete(signIn.id);
    this.#options.emit({
      ...signIn,
      state: 'stopped',
      text: lastChars(`${signIn.text}\n${why}`.trim()),
    });
    child.kill();
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
    }, KILL_GRACE_MS).unref();
  }

  #output(session: Session, chunk: Buffer): void {
    const text = cleanOutput(chunk.toString('utf8'));
    if (!text || session.stopped !== undefined) return;
    const { signIn } = session;
    if (signIn.url === null && session.searched.length < MAX_SEARCHED_CHARS) {
      session.searched = (session.searched + text).slice(0, MAX_SEARCHED_CHARS);
      signIn.url = signInPage(session.searched);
    }
    signIn.text = lastChars(signIn.text + text);
    this.#options.emit({ ...signIn });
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

/** The end of `text`, as much as a sign-in reports. */
function lastChars(text: string): string {
  return text.slice(-MAX_SIGN_IN_TEXT_CHARS);
}

/**
 * The first https address in what a tool printed, if it reads as one: the
 * page to open when the browser did not open by itself. Linear: the
 * pattern can't backtrack, and the text searched is capped.
 */
export function signInPage(text: string): string | null {
  for (const [found] of text.matchAll(/https:\/\/[^\s"'<>]+/g)) {
    if (found.length > MAX_SIGN_IN_URL_CHARS) continue;
    const parsed = SignIn.shape.url.safeParse(found);
    if (parsed.success && parsed.data !== null) return parsed.data;
  }
  return null;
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
