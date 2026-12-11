import {
  MAX_SIGN_IN_TEXT_CHARS,
  MAX_SIGN_IN_URL_CHARS,
  SignInProgress,
} from '@ariadne/contracts';
import { spawn, type ChildProcess } from 'node:child_process';
import { RpcError } from '../rpc.ts';
import { cleanOutput } from '../tool-install/install-run.ts';
import type { Env } from './sign-in-folder.ts';

/**
 * Runs a tool's own browser sign-in in the background (a connection's
 * Claude Code or Codex, an identity's `gh`): passes on what it prints, the
 * page to open and a code the user pastes, and says how it ended. At most
 * one runs per id. It reads nothing the tool keeps.
 */

/** Longest a sign-in may wait for the browser before Ariadne stops it. */
export const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
/** How long a stopped tool has to end before it is killed. */
const KILL_GRACE_MS = 3_000;
/** How long after the tool exits its output may stay open. */
const EXIT_GRACE_MS = 2_000;
/** How much of the start of the output is searched for the page address. */
const MAX_SEARCHED_CHARS = 16_000;

/** A sign-in's progress, for one id. */
export type Progress<Id extends string> = SignInProgress & { id: Id };

/** The tool to start, found, with the environment it signs in with. */
export interface SignInStart {
  /** The tool's name, for what Ariadne says. */
  name: string;
  path: string;
  args: readonly string[];
  env: Env;
  /** Whether the tool reads a code the sign-in page shows from its input. */
  takesCode: boolean;
  /**
   * Checks a sign-in the tool says worked; answers why it is not good
   * enough, if it is not, and the sign-in fails with that.
   */
  verify?: () => Promise<string | undefined>;
}

interface Session<Id extends string> {
  child: ChildProcess;
  signIn: Progress<Id>;
  /** The start of the output, where the page address is looked for. */
  searched: string;
  /** Set once the user or Ariadne stopped it. */
  stopped: string | undefined;
}

export class SignInRunner<Id extends string> {
  readonly #emit: (signIn: Progress<Id>) => void;
  readonly #timeoutMs: number;
  readonly #running = new Map<Id, Session<Id>>();

  constructor(options: {
    /** Gets every change to a running sign-in. */
    emit: (signIn: Progress<Id>) => void;
    timeoutMs?: number | undefined;
  }) {
    this.#emit = options.emit;
    this.#timeoutMs = options.timeoutMs ?? SIGN_IN_TIMEOUT_MS;
  }

  /** The sign-in running for `id`, as it stands. */
  current(id: Id): Progress<Id> | undefined {
    return this.#running.get(id)?.signIn;
  }

  /**
   * Starts `id`'s sign-in, or answers with the one already running. The
   * tool's input stays open: Claude Code ends at once when it closes, and
   * reads a pasted code from it.
   */
  start(id: Id, start: SignInStart): Progress<Id> {
    const running = this.#running.get(id);
    if (running) return running.signIn;
    const child = spawn(start.path, start.args, {
      env: start.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const session: Session<Id> = {
      child,
      signIn: {
        id,
        state: 'waiting',
        url: null,
        text: '',
        takesCode: start.takesCode,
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
      this.#timeoutMs,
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
      void this.#end(session, code, failure, start.verify);
    };
    child.on('error', (error) =>
      end(null, `${start.name} could not start: ${error.message}`),
    );
    child.on('close', (code) => end(code));
    // Something the tool started can keep its output open after it exits.
    child.on('exit', (code) => {
      setTimeout(() => end(code), EXIT_GRACE_MS).unref();
    });
    return session.signIn;
  }

  /** Passes a code from the sign-in page on to `id`'s running sign-in. */
  code(id: Id, code: string): void {
    const session = this.#running.get(id);
    if (!session?.signIn.takesCode)
      throw new RpcError(
        'bad_request',
        'That sign-in has ended. Sign in again to get a new code.',
      );
    session.child.stdin?.write(`${code}\n`);
  }

  /** Stops `id`'s running sign-in, if one runs. */
  stop(id: Id): void {
    const session = this.#running.get(id);
    if (session) this.#stop(session, 'Sign-in stopped.');
  }

  /** Stops every running sign-in: the host is closing. */
  close(): void {
    for (const session of this.#running.values())
      this.#stop(session, 'Ariadne stopped the sign-in as it closed.');
  }

  /** Says how a sign-in ended, once it is checked. */
  async #end(
    session: Session<Id>,
    code: number | null,
    failure: string | undefined,
    verify: SignInStart['verify'],
  ): Promise<void> {
    const { signIn } = session;
    let why = failure;
    // Still counts as running while it is checked, so a second start
    // waits for the answer instead of starting the tool again.
    if (code === 0 && why === undefined && verify && !session.stopped)
      why = await verify().catch((error: unknown) =>
        error instanceof Error ? error.message : String(error),
      );
    if (this.#running.get(signIn.id) === session)
      this.#running.delete(signIn.id);
    // A stopped sign-in already said so; a new one may run by now.
    if (session.stopped !== undefined) return;
    this.#emit({
      ...signIn,
      state: code === 0 && why === undefined ? 'done' : 'failed',
      text: why ? lastChars(`${signIn.text}\n${why}`.trim()) : signIn.text,
    });
  }

  /**
   * Stops a sign-in and says so at once, so a new one for the same id may
   * start right away without a late word from this one. A tool that
   * ignores the request is killed after a moment: it may hold the
   * loopback port the next sign-in needs.
   */
  #stop(session: Session<Id>, why: string): void {
    if (session.stopped !== undefined) return;
    session.stopped = why;
    const { signIn, child } = session;
    if (this.#running.get(signIn.id) === session)
      this.#running.delete(signIn.id);
    this.#emit({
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

  #output(session: Session<Id>, chunk: Buffer): void {
    const text = cleanOutput(chunk.toString('utf8'));
    if (!text || session.stopped !== undefined) return;
    const { signIn } = session;
    if (signIn.url === null && session.searched.length < MAX_SEARCHED_CHARS) {
      session.searched = (session.searched + text).slice(0, MAX_SEARCHED_CHARS);
      signIn.url = signInPage(session.searched);
    }
    signIn.text = lastChars(signIn.text + text);
    this.#emit({ ...signIn });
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
    const parsed = SignInProgress.shape.url.safeParse(found);
    if (parsed.success && parsed.data !== null) return parsed.data;
  }
  return null;
}
