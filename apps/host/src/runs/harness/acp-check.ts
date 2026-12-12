import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LineRpc } from '../../line-rpc.ts';
import { openSession, type OpenedSession } from './acp-session.ts';
import {
  acpEnv,
  ANTIGRAVITY_CLI,
  COPILOT_CLI,
  GEMINI_CLI,
  type AcpAgent,
} from '../../acp/acp-agents.ts';
import {
  findAgent,
  spawnAgent,
  type SpawnAgent,
} from '../../acp/acp-program.ts';

/**
 * Checks an installed ACP agent the way a run starts it, without sending a
 * prompt: it finds the program, checks its sign-in settings, starts it
 * with the run's arguments and environment, and opens a session through
 * Ariadne's own handshake. The report holds what the agent answered, so a
 * profile built from docs and stand-ins can be checked against the real
 * program. Run it on a computer where the agent is installed:
 *
 *   node apps/host/src/runs/harness/acp-check.ts antigravity [--home <folder>]
 *
 * (Node 22 before 22.18 needs `--experimental-strip-types`.)
 *
 * `--home` points the agent's home folder variables at another folder, to
 * see what it does with no saved settings there.
 */

const AGENTS: Record<string, AcpAgent> = {
  antigravity: ANTIGRAVITY_CLI,
  copilot: COPILOT_CLI,
  gemini: GEMINI_CLI,
};

/** How long the agent may take to open a session. */
const OPEN_TIMEOUT_MS = 60_000;
/** How much of a line the report keeps. */
const MAX_LINE_CHARS = 2_000;
/** How many lines the report keeps; the agent's output is untrusted. */
const MAX_LINES = 200;

export interface AcpCheck {
  agent: AcpAgent;
  find(): Promise<{ command: string; args: string[] } | undefined>;
  spawn: SpawnAgent;
  env: Record<string, string | undefined>;
  cwd: string;
  home: string;
  timeoutMs?: number;
}

export interface AcpReport {
  agent: string;
  /** The command and arguments it started with. */
  started: string[] | null;
  /** Why a run would not start it, from its settings files. */
  signInProblem: string | null;
  /** The session it opened, or why it did not. */
  session: OpenedSession | { error: string } | null;
  /** What Ariadne noted, such as the version that started. */
  notes: string[];
  /** Every message it wrote, in order, up to `MAX_LINES` lines in all. */
  messages: unknown[];
  /** Lines on its stdout that are no JSON: none, for an ACP agent. */
  otherStdout: string[];
  stderr: string;
  exitCode: number | null;
}

/** Runs the check and reports what the agent did. */
export async function checkAcpAgent(check: AcpCheck): Promise<AcpReport> {
  const { agent } = check;
  const report: AcpReport = {
    agent: agent.name,
    started: null,
    signInProblem:
      (await agent.signInProblem?.({ cwd: check.cwd, home: check.home })) ??
      null,
    session: null,
    notes: [],
    messages: [],
    otherStdout: [],
    stderr: '',
    exitCode: null,
  };
  // A run would not start it: never drive it on an API key, even to check.
  if (report.signInProblem !== null) return report;
  const program = await check.find();
  if (!program) {
    report.session = { error: agent.notInstalled };
    return report;
  }
  const command = { ...program, args: [...program.args, ...agent.args] };
  report.started = [command.command, ...command.args];
  const channel = check.spawn(command, {
    cwd: check.cwd,
    env: { ...check.env, ...agent.extraEnv },
  });
  // Every line goes into the report before Ariadne's client reads it.
  const recorded: typeof channel = {
    ...channel,
    exited: channel.exited,
    onLine: (listener) =>
      channel.onLine((line) => {
        if (report.messages.length + report.otherStdout.length < MAX_LINES)
          try {
            report.messages.push(JSON.parse(line));
          } catch {
            report.otherStdout.push(line.slice(0, MAX_LINE_CHARS));
          }
        listener(line);
      }),
  };
  const rpc = new LineRpc(
    recorded,
    {
      notification: () => {},
      request: () => Promise.reject(new Error('Not supported by the check')),
    },
    { name: agent.name, jsonrpc: true },
  );
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('it did not open a session in time')),
      check.timeoutMs ?? OPEN_TIMEOUT_MS,
    );
  });
  try {
    report.session = await Promise.race([
      openSession({
        rpc,
        agent,
        params: {
          cwd: check.cwd,
          model: null,
          permissionMode: 'ask',
          text: '',
        },
        sink: {
          session: () => {},
          note: (text) => report.notes.push(text),
          append: () => {},
          ask: () =>
            Promise.resolve({ allow: false, message: 'Only a check.' }),
          turnEnded: () => {},
          usage: () => {},
          spending: () => {},
          error: (text) => report.notes.push(text),
          fail: (text) => report.notes.push(text),
          handedOff: () => {},
        },
        version: 'check',
        replaying: () => {},
      }),
      timeout,
    ]);
  } catch (error) {
    report.session = {
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
    channel.close();
  }
  const { code, stderr } = await channel.exited;
  report.exitCode = code;
  report.stderr = stderr;
  return report;
}

/**
 * The variables that name a home folder, all pointed at `home`. Antigravity
 * CLI takes its home from `USERPROFILE` on Windows and keeps its Google
 * login in the system keychain, so another home does not sign it out.
 */
function homeEnv(home: string): Record<string, string> {
  return { HOME: home, USERPROFILE: home, GEMINI_CLI_HOME: home };
}

async function main(argv: string[]): Promise<void> {
  const agent = AGENTS[argv[0] ?? ''];
  const homeAt = argv.indexOf('--home');
  const otherHome = homeAt >= 0 ? argv[homeAt + 1] : undefined;
  if (!agent || (homeAt >= 0 && !otherHome)) {
    console.error(
      `Usage: node acp-check.ts <${Object.keys(AGENTS).join('|')}> [--home <folder>]`,
    );
    process.exitCode = 2;
    return;
  }
  const home = otherHome ?? homedir();
  const env = acpEnv(
    {
      ...process.env,
      ...(otherHome ? homeEnv(otherHome) : {}),
    },
    agent,
  );
  const cwd = mkdtempSync(join(tmpdir(), 'ariadne-acp-check-'));
  try {
    const report = await checkAcpAgent({
      agent,
      find: () =>
        findAgent(agent.candidates({ platform: process.platform, env, home })),
      spawn: spawnAgent,
      env,
      cwd,
      home,
    });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Run as a program (Node before 24 has no `import.meta.main`).
const script = process.argv[1];
if (script && import.meta.url === pathToFileURL(script).href)
  await main(process.argv.slice(2));
