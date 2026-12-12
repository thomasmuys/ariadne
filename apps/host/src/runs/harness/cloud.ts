import type { RunModel } from '@ariadne/contracts';
import { spawn } from 'node:child_process';
import {
  claudeAuth,
  type RunStatus,
} from '../../claude-code/claude-sign-in.ts';
import { NO_CLAUDE_TEXT } from '../../claude-code/claude-program.ts';
import {
  branchNote,
  MAX_TERMINAL_CHARS,
  plainText,
  sentAnswer,
  sessionIn,
  startProblem,
} from './cloud-output.ts';
import {
  type Harness,
  type HarnessProcess,
  type HarnessSink,
  type HarnessStart,
  withInstructions,
} from './harness.ts';
import { openTerminal, type OpenTerminal } from './terminal.ts';

/**
 * Claude Code runs that work in a cloud session on claude.ai instead of on
 * this computer, so they keep going with it shut. Started with the user's
 * own `claude`, signed in to their Claude account: Ariadne never sees or
 * keeps a claude.ai token. A new session starts with `claude --cloud`,
 * which only works in an interactive terminal, so it gets one of its own;
 * a reply goes to the session with `claude -p --cloud <id>`.
 */

/** How long a new session may take to start: a repository may be uploaded. */
const START_TIMEOUT_MS = 180_000;
/** How long Claude Code may go on once it showed the link, for its notes. */
const AFTER_LINK_MS = 2_000;
/** How long sending a reply may take. */
const SEND_TIMEOUT_MS = 60_000;

export interface CloudOptions {
  /** Looks for the Claude Code to start, before each start. */
  path: () => Promise<string | undefined>;
  env: Record<string, string | undefined>;
  /** Starts a program in a terminal of its own; tests pass a stand-in. */
  terminal?: OpenTerminal | undefined;
  /** Asks Claude Code how it is signed in; tests pass a stand-in. */
  authStatus?: RunStatus | undefined;
  /** How long Claude Code may go on once it showed the link; tests shorten it. */
  afterLinkMs?: number | undefined;
}

/** What a run says when Claude Code cannot reach the cloud as it is signed in. */
const SIGN_IN_TEXT: Record<string, string> = {
  signedOut:
    'Claude Code is not signed in. Cloud runs need your Claude account: run `claude auth login` in a terminal, then reply to try again.',
  apiKey:
    'Claude Code is signed in with an API key. Cloud runs use your Claude subscription only: sign out (`claude auth logout`), remove the key from Claude Code’s settings, run `claude auth login`, then reply to try again.',
  unknown:
    'Claude Code did not say how it is signed in. Update it (`claude update`), then reply to try again.',
  notInstalled: NO_CLAUDE_TEXT,
};

/** Claude Code in a cloud session. */
export class CloudHarness implements Harness {
  readonly name = 'Claude Code';
  readonly maxStartChars = MAX_COMMAND_LINE_CHARS;
  readonly #options: CloudOptions;

  constructor(options: CloudOptions) {
    this.#options = options;
  }

  models(): Promise<RunModel[]> {
    // The cloud session picks its model on claude.ai.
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
    const env = { ...this.#options.env, ...params.env };
    const path = await this.#options.path();
    const auth = await claudeAuth(path, env, this.#options.authStatus);
    if (signal.aborted) return;
    const refusal = SIGN_IN_TEXT[auth.state];
    if (refusal !== undefined || !path) {
      sink.fail(refusal ?? NO_CLAUDE_TEXT);
      return;
    }
    if (params.resume) {
      await sendTo({ path, env }, params, sink, signal);
      return;
    }
    const instructed = withInstructions(params.text, params.instructions);
    // The prompt goes on the command line, which Windows caps (8,191
    // characters through an npm `.cmd` shim): past that, start without the
    // instructions and say so, rather than fail.
    const fits = instructed.length <= MAX_COMMAND_LINE_CHARS;
    if (!fits) sink.note(TOO_LONG_FOR_CLOUD_TEXT);
    await startSession(
      this.#options.terminal ?? openTerminal,
      {
        path,
        cwd: params.cwd,
        env,
        text: fits ? instructed : params.text,
        afterLinkMs: this.#options.afterLinkMs ?? AFTER_LINK_MS,
      },
      sink,
      signal,
    );
  }
}

/** Most of a new cloud session's prompt with instructions, in characters. */
const MAX_COMMAND_LINE_CHARS = 8_000;

const TOO_LONG_FOR_CLOUD_TEXT =
  'The project’s instructions and memory and this prompt together are too long for Claude Code to start a cloud session with, so it started without the instructions and memory. Shorten the Instructions or Memory page to send them.';

/**
 * Starts a new cloud session from the run's folder and reports its link
 * once Claude Code shows it, then ends Claude Code: the session goes on
 * without it.
 */
async function startSession(
  terminal: OpenTerminal,
  start: {
    path: string;
    cwd: string;
    env: Record<string, string | undefined>;
    text: string;
    afterLinkMs: number;
  },
  sink: HarnessSink,
  signal: AbortSignal,
): Promise<void> {
  // `=` keeps a prompt that starts with `-` from reading as an option.
  // The prompt goes on the command line, so other local users can see it in
  // the process list: `claude --cloud` takes a new session's prompt no other
  // way (it refuses `-p` and does not read its input).
  const child = await terminal(start.path, [`--cloud=${start.text}`], {
    cwd: start.cwd,
    env: start.env,
  });
  let output = '';
  let found: { id: string; url: string } | undefined;
  let problem: string | undefined;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      child.kill();
      resolve();
    };
    const timer = setTimeout(finish, START_TIMEOUT_MS);
    signal.addEventListener('abort', finish, { once: true });
    child.onExit(finish);
    // A Stop while the terminal opened: no session is started.
    if (signal.aborted) {
      finish();
      return;
    }
    child.onData((data) => {
      if (problem) return;
      // Kept to its end: what matters is the latest the terminal shows.
      output = (output + data).slice(-MAX_TERMINAL_CHARS);
      if (found) return; // Still read for its notes, until `finish`.
      const text = plainText(output);
      found = sessionIn(text);
      problem = found ? undefined : startProblem(text);
      if (problem) finish();
      else if (found) setTimeout(finish, start.afterLinkMs);
    });
  });
  // Once the link showed, the cloud session exists and works on even after
  // a Stop, so it is still recorded.
  if (signal.aborted && !found) return;
  const text = plainText(output);
  if (!found) {
    sink.fail(
      problem ??
        'Claude Code did not start a cloud session. Run `claude --cloud` in a terminal in this folder to see why, then reply to try again.',
    );
    return;
  }
  const branch = branchNote(text);
  if (branch) sink.note(branch);
  sink.session(found.id);
  sink.note(`Sent to a cloud session: ${found.url}`);
  sink.handedOff(found.url);
}

/** Sends the user's reply to the run's cloud session. */
async function sendTo(
  { path, env }: { path: string; env: Record<string, string | undefined> },
  params: HarnessStart,
  sink: HarnessSink,
  signal: AbortSignal,
): Promise<void> {
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      path,
      ['-p', '--cloud', params.resume ?? '', '--output-format', 'json'],
      {
        cwd: params.cwd,
        env,
        windowsHide: true,
        timeout: SEND_TIMEOUT_MS,
        signal,
      },
    );
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString('utf8')).slice(0, MAX_TERMINAL_CHARS);
    });
    child.stderr.resume();
    child.stdin.on('error', () => {
      // It exited before reading the message; its output says why.
    });
    // A Stop ends it with an abort error: nothing more to report.
    child.on('error', (error) => {
      if (signal.aborted) resolve('');
      else reject(error);
    });
    child.on('close', () => resolve(stdout));
    // On its input, so a long reply never meets a command line's limit.
    child.stdin.end(params.text);
  });
  if (signal.aborted) return;
  const answer = sentAnswer(output);
  if ('error' in answer) {
    sink.fail(answer.error);
    return;
  }
  sink.note('Sent to the cloud session.');
  sink.handedOff(answer.sent.url);
}
