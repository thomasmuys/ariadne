import type { RunModel } from '@ariadne/contracts';
import { spawn } from 'node:child_process';
import { codexSignInProblem, type CodexAccess } from '../../codex/codex.ts';
import { readCodexSignIn } from '../../codex/codex-account.ts';
import { NO_CODEX_TEXT } from '../../codex/codex-program.ts';
import { lineSplitter } from '../../line-rpc.ts';
import { cap, MAX_ERROR_CHARS } from '../records/text.ts';
import {
  type Harness,
  type HarnessProcess,
  type HarnessSink,
  type HarnessStart,
  withInstructions,
} from './harness.ts';

/**
 * Codex runs that work in a thread on Codex Cloud instead of on this
 * computer, so they keep going with it shut. Started with the user's own
 * `codex`, signed in with ChatGPT: Ariadne never sees or keeps a token.
 *
 * `codex exec --cloud --json` (0.175 and later) starts the thread from the
 * folder's GitHub repository and prints its events until the turn ends;
 * `codex exec resume --cloud <thread>` sends a reply. Ctrl-C or SIGTERM
 * would interrupt the cloud turn, so once the turn has started Ariadne
 * ends Codex with SIGKILL and the thread works on without it.
 */

/** How long Codex may take to start the turn: a repository may be cloned. */
const START_TIMEOUT_MS = 180_000;

/** Where Codex's cloud threads are seen and steered; there is no link to one. */
const CODEX_CLOUD_URL = 'https://chatgpt.com/codex';

/** Most of Codex's error output kept, for the reason it stopped. */
const MAX_STDERR_CHARS = 4_000;

/** A thread id as Codex prints it: a UUID. */
const THREAD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What a cloud run's prompt asks of Codex besides the user's words: its
 * work comes back for review from this branch, since a cloud thread's
 * changes reach this computer only through GitHub.
 */
export function withBranchAsk(text: string, branch: string): string {
  return `${text}

---
When you finish, commit your changes and push them to the branch \`${branch}\` on \`origin\` (create it if it does not exist), so they come back to Ariadne for review.`;
}

/** Codex in a thread on Codex Cloud. */
export class CodexCloudHarness implements Harness {
  readonly name = 'Codex';
  readonly #access: Pick<CodexAccess, 'path' | 'spawn' | 'env'>;

  constructor(access: Pick<CodexAccess, 'path' | 'spawn' | 'env'>) {
    this.#access = access;
  }

  models(): Promise<RunModel[]> {
    // The cloud thread picks its model on Codex Cloud.
    return Promise.resolve([]);
  }

  start(params: HarnessStart, sink: HarnessSink): HarnessProcess {
    const abort = new AbortController();
    const done = this.#run(params, sink, abort.signal);
    return {
      send: () => false,
      end: () => {},
      abort: () => abort.abort(),
      done,
    };
  }

  async #run(
    params: HarnessStart,
    sink: HarnessSink,
    signal: AbortSignal,
  ): Promise<void> {
    // Read through a call: a Stop can come during any `await`.
    const stopped = () => signal.aborted;
    const env = { ...this.#access.env, ...params.env };
    const path = await this.#access.path();
    if (stopped()) return;
    if (!path) {
      sink.fail(NO_CODEX_TEXT);
      return;
    }
    // Refuse before anything reaches the cloud rather than use an API key.
    const signIn = await readCodexSignIn(
      { spawn: this.#access.spawn, env },
      path,
    );
    if (stopped()) return;
    const problem =
      'error' in signIn ? signIn.error : codexSignInProblem(signIn.read);
    if (problem) {
      sink.fail(problem);
      return;
    }
    // A resumed session got the instructions when it started.
    const asked = params.resume
      ? params.text
      : withInstructions(params.text, params.instructions);
    const text = params.cloudBranch
      ? withBranchAsk(asked, params.cloudBranch)
      : asked;
    const args = params.resume
      ? ['exec', 'resume', '--cloud', params.resume, '--json', '-']
      : ['exec', '--cloud', '--json', '-'];
    const started = await startTurn(
      {
        path,
        args,
        cwd: params.cwd,
        env,
        text,
        resuming: Boolean(params.resume),
      },
      signal,
    );
    if ('problem' in started) {
      if (!stopped()) sink.fail(started.problem);
      return;
    }
    const thread = params.resume ?? started.thread;
    if (thread === undefined) {
      sink.fail(
        'Codex started a cloud turn without saying which thread it is in.',
      );
      return;
    }
    sink.session(thread);
    sink.note(
      params.resume
        ? 'Sent to the Codex Cloud thread.'
        : `Sent to a Codex Cloud thread (${thread}).`,
    );
    sink.handedOff(CODEX_CLOUD_URL);
  }
}

/**
 * Starts Codex and waits until the cloud turn has started, then lets go of
 * it with SIGKILL, which leaves the turn working. Answers with the thread
 * it started on, or why it did not start.
 */
function startTurn(
  start: {
    path: string;
    args: string[];
    cwd: string;
    env: Record<string, string | undefined>;
    text: string;
    /** A reply to a thread Ariadne already knows. */
    resuming: boolean;
  },
  signal: AbortSignal,
): Promise<{ thread: string | undefined } | { problem: string }> {
  return new Promise((resolve) => {
    const child = spawn(start.path, start.args, {
      cwd: start.cwd,
      env: start.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let thread: string | undefined;
    let reported: string | undefined;
    let stderr = '';
    let settled = false;
    const settle = (
      answer: { thread: string | undefined } | { problem: string },
      how: NodeJS.Signals,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (child.exitCode === null && child.signalCode === null) child.kill(how);
      resolve(answer);
    };
    // A Stop before the turn started: SIGTERM lets Codex call off the turn.
    // Windows has no SIGTERM (Node ends the process at once), so there a
    // turn admitted in that moment works on.
    const onAbort = () => {
      settle({ problem: 'Stopped.' }, 'SIGTERM');
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      settle(
        {
          problem:
            'Codex did not start a cloud thread in time. Run `codex exec --cloud` in a terminal in this folder to see why, then reply to try again.',
        },
        'SIGTERM',
      );
    }, START_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-MAX_STDERR_CHARS);
    });
    child.stdout.on(
      'data',
      lineSplitter((line) => {
        const event = parseEvent(line);
        if (event?.type === 'thread.started') thread = event.thread;
        else if (event?.type === 'error') reported ??= event.message;
        else if (event?.type === 'turn.started')
          // A new thread Ariadne could not name would work on unseen:
          // SIGTERM calls its turn off instead.
          settle(
            { thread },
            thread !== undefined || start.resuming ? 'SIGKILL' : 'SIGTERM',
          );
      }),
    );
    child.stdin.on('error', () => {
      // It exited before reading the prompt; its output says why.
    });
    child.on('error', (error) => {
      settle({ problem: `Codex could not start: ${error.message}` }, 'SIGTERM');
    });
    child.on('close', () => {
      settle(
        { problem: cap(reported ?? exitProblem(stderr), MAX_ERROR_CHARS) },
        'SIGTERM',
      );
    });
    // On its input, so a long prompt never meets a command line's limit.
    child.stdin.end(start.text);
    if (signal.aborted) onAbort();
  });
}

/** What Ariadne reads of one line of `codex exec --json`. */
type ExecEvent =
  | { type: 'thread.started'; thread: string | undefined }
  | { type: 'turn.started' }
  | { type: 'error'; message: string };

/**
 * One line of Codex's JSONL output, as far as starting a turn needs it. A
 * failed turn reads as an error; anything else is left out.
 */
export function parseEvent(line: string): ExecEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const event = value as Record<string, unknown>;
  switch (event['type']) {
    case 'thread.started': {
      const id = event['thread_id'];
      return {
        type: 'thread.started',
        thread: typeof id === 'string' && THREAD_ID.test(id) ? id : undefined,
      };
    }
    case 'turn.started':
      return { type: 'turn.started' };
    case 'error':
      return { type: 'error', message: messageOf(event['message']) };
    case 'turn.failed': {
      const error = event['error'];
      return {
        type: 'error',
        message: messageOf(
          typeof error === 'object' && error !== null
            ? (error as Record<string, unknown>)['message']
            : undefined,
        ),
      };
    }
    default:
      return undefined;
  }
}

const messageOf = (value: unknown): string =>
  typeof value === 'string' && value.trim()
    ? `Codex Cloud: ${value.trim()}`
    : 'Codex Cloud reported an error.';

/**
 * Words for why Codex exited before the turn started, from its error
 * output: the `Error:` line it prints (before a backtrace), else its end.
 */
export function exitProblem(stderr: string): string {
  const line = stderr
    .split('\n')
    .map((part) => part.trim())
    .find((part) => part.startsWith('Error:'));
  const said = line?.slice('Error:'.length).trim();
  if (said && /sign in with chatgpt/i.test(said))
    return 'Codex Cloud needs your ChatGPT sign-in: run `codex login` in a terminal and sign in with ChatGPT, then reply to try again.';
  if (said) return `Codex did not start the cloud thread: ${said}`;
  return 'Codex stopped before it started the cloud thread. Run `codex exec --cloud` in a terminal in this folder to see why, then reply to try again.';
}
