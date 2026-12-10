import {
  CONNECTION_DEFAULT_NAMES,
  type InstallAction,
  type InstallPlan,
  type InstallTool,
} from '@ariadne/contracts';
import { NPM_PACKAGES } from './latest-version.ts';

/**
 * What installing or updating a tool runs on this computer. Only each
 * company's own method: Anthropic's and OpenAI's installer scripts, which
 * put the tool in the user's own folders, and Google's npm package. Nothing
 * here asks for admin rights; a step that would need them is planned as
 * `blocked`, with the command to run in a terminal instead.
 */

/** What the plan needs to know about this computer. Tests pass their own. */
export interface InstallProbe {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
  /** The first of `candidates` that is a program this process may run. */
  firstRunnable(candidates: string[]): Promise<string | undefined>;
  /** The real path of the tool's program now, if it is installed. */
  installed(tool: InstallTool): Promise<string | undefined>;
  /** npm, if this computer has it; looked up only when a plan needs it. */
  npm(): Promise<Npm | undefined>;
  /** Whether this user may write in `path`, or make it. */
  writable(path: string): Promise<boolean>;
}

/** How to start npm, and where it puts global packages. */
export interface Npm {
  command: string;
  args: string[];
  /** The folder its `node` is in, which npm's scripts need on PATH. */
  nodeFolder: string;
  /** `npm prefix -g`. */
  prefix: string;
}

/** A program to start, with what it needs. */
export interface InstallCommand {
  command: string;
  args: string[];
  /** Folders put in front of PATH, so the step finds `curl` or `node`. */
  pathFirst: string[];
}

/** A plan, and what to start when it isn't blocked. */
export interface PlannedInstall {
  plan: InstallPlan;
  run: InstallCommand | undefined;
}

/** The company that makes each tool. */
const MAKERS: Record<InstallTool, string> = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  gemini: 'Google',
};

/** Each tool's own installer script: for macOS and Linux, and for Windows. */
const SCRIPTS: Record<
  Exclude<InstallTool, 'gemini'>,
  { unix: string; windows: string }
> = {
  // As code.claude.com/docs/en/setup gives them.
  claude: {
    unix: 'curl -fsSL https://claude.ai/install.sh | bash',
    windows: 'irm https://claude.ai/install.ps1 | iex',
  },
  // As OpenAI's Codex README gives them (github.com/openai/codex).
  codex: {
    unix: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    windows: 'irm https://chatgpt.com/codex/install.ps1 | iex',
  },
};

/** How to install or update `tool` here, or why Ariadne can't. */
export function planInstall(
  probe: InstallProbe,
  tool: InstallTool,
  action: InstallAction,
): Promise<PlannedInstall> {
  if (action === 'update') return planUpdate(probe, tool);
  return tool === 'gemini'
    ? npmPlan(probe, tool, action)
    : scriptPlan(probe, tool, action);
}

async function planUpdate(
  probe: InstallProbe,
  tool: InstallTool,
): Promise<PlannedInstall> {
  const name = CONNECTION_DEFAULT_NAMES[tool];
  const path = await probe.installed(tool);
  if (!path)
    return blocked(tool, 'update', {
      how: 'its own updater',
      blocked: `${name} is not installed on this computer, so there is nothing to update.`,
      manual: installManual(probe, tool),
    });
  // Claude Code updates itself, however it was installed.
  if (tool === 'claude')
    return {
      plan: {
        tool,
        action: 'update',
        how: 'its own updater',
        command: 'claude update',
        where: path,
        blocked: null,
        manual: 'claude update',
      },
      run: { command: path, args: ['update'], pathFirst: [] },
    };
  if (/[\\/]node_modules[\\/]/i.test(path))
    return npmPlan(probe, tool, 'update');
  if (fromHomebrew(path))
    return blocked(tool, 'update', {
      how: 'Homebrew',
      blocked: `${name} came from Homebrew, so Homebrew updates it. Run this in a terminal.`,
      manual:
        tool === 'codex'
          ? 'brew upgrade --cask codex'
          : 'brew upgrade gemini-cli',
    });
  if (tool === 'codex') return scriptPlan(probe, tool, 'update');
  return blocked(tool, 'update', {
    how: 'npm',
    blocked: `Ariadne can't tell how ${name} was installed (${path}), so it leaves updating it to you.`,
    manual: npmCommand(tool),
  });
}

/** Whether a program's real path is in a Homebrew folder. */
function fromHomebrew(path: string): boolean {
  return /[\\/](?:Cellar|Caskroom)[\\/]|^\/home\/linuxbrew\//.test(path);
}

async function scriptPlan(
  probe: InstallProbe,
  tool: Exclude<InstallTool, 'gemini'>,
  action: InstallAction,
): Promise<PlannedInstall> {
  const script = SCRIPTS[tool];
  const how = `its own installer, from ${MAKERS[tool]}`;
  if (probe.platform === 'win32') {
    const root =
      probe.env['SystemRoot'] ?? probe.env['SYSTEMROOT'] ?? 'C:\\Windows';
    const powershell = await probe.firstRunnable([
      `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    ]);
    const plan = {
      tool,
      action,
      how,
      where: windowsFolder(probe, tool),
      manual: script.windows,
    };
    if (!powershell)
      return blocked(tool, action, {
        ...plan,
        blocked:
          'Ariadne could not find Windows PowerShell. Run this in PowerShell yourself.',
      });
    return {
      plan: { ...plan, command: script.windows, blocked: null },
      run: {
        command: powershell,
        // Reading a script into `iex` is not running a script file, so the
        // execution policy is not what stops it; Bypass only keeps a
        // locked-down policy from refusing the installer's own modules.
        args: [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          script.windows,
        ],
        pathFirst: [],
      },
    };
  }
  const [bash, curl] = await Promise.all([
    probe.firstRunnable(['/bin/bash', '/usr/bin/bash']),
    probe.firstRunnable(curlCandidates(probe)),
  ]);
  const plan = {
    tool,
    action,
    how,
    where: `${probe.home}/.local/bin`,
    manual: script.unix,
  };
  if (!bash || !curl)
    return blocked(tool, action, {
      ...plan,
      blocked: `The installer needs ${!curl ? 'curl' : 'bash'}, which Ariadne could not find. Install it, or run this in a terminal.`,
    });
  return {
    plan: { ...plan, command: script.unix, blocked: null },
    run: {
      // With pipefail, a download that fails fails the step: otherwise the
      // shell reading the empty script ends well and hides it.
      command: bash,
      args: ['-o', 'pipefail', '-c', script.unix],
      pathFirst: [parentOf(curl)],
    },
  };
}

function curlCandidates({ env }: InstallProbe): string[] {
  const onPath = (env['PATH'] ?? '')
    .split(':')
    .filter((dir) => dir.startsWith('/'))
    .map((dir) => `${dir}/curl`);
  return [
    ...onPath,
    '/usr/bin/curl',
    '/bin/curl',
    '/usr/local/bin/curl',
    '/opt/homebrew/bin/curl',
  ];
}

/** Where each installer script puts its tool on Windows. */
function windowsFolder({ env, home }: InstallProbe, tool: InstallTool): string {
  if (tool === 'codex')
    return `${env['LOCALAPPDATA'] ?? `${home}\\AppData\\Local`}\\Programs\\OpenAI\\Codex\\bin`;
  return `${home}\\.local\\bin`;
}

function npmCommand(tool: InstallTool): string {
  return `npm install -g ${NPM_PACKAGES[tool]}@latest`;
}

async function npmPlan(
  probe: InstallProbe,
  tool: InstallTool,
  action: InstallAction,
): Promise<PlannedInstall> {
  const name = CONNECTION_DEFAULT_NAMES[tool];
  const command = npmCommand(tool);
  const npm = await probe.npm();
  const how = `its npm package, from ${MAKERS[tool]}`;
  if (!npm)
    return blocked(tool, action, {
      how,
      blocked: `${name} installs with npm, which comes with Node.js 20 or later. Install Node.js from nodejs.org, then check again, or run this in a terminal.`,
      manual: command,
    });
  const windows = probe.platform === 'win32';
  const sep = windows ? '\\' : '/';
  const where = windows ? npm.prefix : `${npm.prefix}/bin`;
  const folders = windows
    ? [npm.prefix, `${npm.prefix}${sep}node_modules`]
    : [where, `${npm.prefix}/lib/node_modules`];
  const writable = await Promise.all(folders.map((f) => probe.writable(f)));
  if (writable.includes(false))
    return blocked(tool, action, {
      how,
      where,
      blocked: `npm puts programs in ${npm.prefix}, which needs admin rights on this computer. Ariadne doesn't ask for those: run this in a terminal yourself, or set npm up to install into a folder of your own.`,
      manual: command,
    });
  return {
    plan: { tool, action, how, command, where, blocked: null, manual: command },
    run: {
      command: npm.command,
      args: [...npm.args, 'install', '-g', `${NPM_PACKAGES[tool]}@latest`],
      pathFirst: [npm.nodeFolder],
    },
  };
}

/** The command that installs `tool` here, for the user to run. */
function installManual(probe: InstallProbe, tool: InstallTool): string {
  if (tool === 'gemini') return npmCommand(tool);
  const script = SCRIPTS[tool];
  return probe.platform === 'win32' ? script.windows : script.unix;
}

function blocked(
  tool: InstallTool,
  action: InstallAction,
  plan: Pick<InstallPlan, 'how' | 'blocked' | 'manual'> &
    Partial<Pick<InstallPlan, 'where'>>,
): PlannedInstall {
  return {
    plan: {
      tool,
      action,
      command: null,
      where: null,
      ...plan,
    },
    run: undefined,
  };
}

/** The folder a path is in, for paths of either kind. */
function parentOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut > 0 ? path.slice(0, cut) : path;
}
