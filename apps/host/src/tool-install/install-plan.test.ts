import type { InstallTool } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { planInstall, type InstallProbe, type Npm } from './install-plan.ts';

/** A computer where `programs` exist, and npm writes where `writable` says. */
function probe(fields: {
  platform?: NodeJS.Platform;
  programs?: string[];
  installed?: Partial<Record<InstallTool, string>>;
  npm?: Npm;
  writable?: (path: string) => boolean;
}): InstallProbe {
  const programs = new Set(fields.programs ?? []);
  return {
    platform: fields.platform ?? 'linux',
    env:
      fields.platform === 'win32'
        ? {
            SystemRoot: 'C:\\Windows',
            LOCALAPPDATA: 'C:\\Users\\ada\\AppData\\Local',
          }
        : { PATH: '/usr/bin:/bin' },
    home: fields.platform === 'win32' ? 'C:\\Users\\ada' : '/home/ada',
    firstRunnable: (candidates) =>
      Promise.resolve(candidates.find((c) => programs.has(c))),
    installed: (tool) => Promise.resolve(fields.installed?.[tool]),
    npm: () => Promise.resolve(fields.npm),
    writable: (path) => Promise.resolve(fields.writable?.(path) ?? true),
  };
}

const UNIX = ['/bin/bash', '/bin/sh', '/usr/bin/curl'];
const NPM: Npm = {
  command: '/usr/local/bin/npm',
  args: [],
  nodeFolder: '/usr/local/bin',
  prefix: '/usr/local',
};

describe('planInstall', () => {
  it("runs Anthropic's installer script for Claude Code, into the user's folder", async () => {
    const { plan, run } = await planInstall(
      probe({ programs: UNIX }),
      'claude',
      'install',
    );
    expect(plan).toEqual({
      tool: 'claude',
      action: 'install',
      how: 'its own installer, from Anthropic',
      command: 'curl -fsSL https://claude.ai/install.sh | bash',
      where: '/home/ada/.local/bin',
      blocked: null,
      manual: 'curl -fsSL https://claude.ai/install.sh | bash',
    });
    expect(run).toEqual({
      command: '/bin/bash',
      args: [
        '-o',
        'pipefail',
        '-c',
        'curl -fsSL https://claude.ai/install.sh | bash',
      ],
      pathFirst: ['/usr/bin'],
    });
  });

  it("runs OpenAI's installer for Codex with PowerShell on Windows", async () => {
    const powershell =
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    const { plan, run } = await planInstall(
      probe({ platform: 'win32', programs: [powershell] }),
      'codex',
      'install',
    );
    expect(plan.command).toBe(
      'irm https://chatgpt.com/codex/install.ps1 | iex',
    );
    expect(plan.where).toBe(
      'C:\\Users\\ada\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin',
    );
    expect(run?.command).toBe(powershell);
    expect(run?.args.at(-1)).toBe(
      'irm https://chatgpt.com/codex/install.ps1 | iex',
    );
  });

  it('says what is missing when the script cannot run, with the steps for a terminal', async () => {
    const { plan, run } = await planInstall(
      probe({ programs: ['/bin/sh'] }),
      'codex',
      'install',
    );
    expect(run).toBeUndefined();
    expect(plan.blocked).toBe(
      'The installer needs curl, which Ariadne could not find. Install it, or run this in a terminal.',
    );
    expect(plan.manual).toBe(
      'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    );
  });

  it("installs Gemini CLI with Google's npm package where npm may write", async () => {
    const { plan, run } = await planInstall(
      probe({ npm: NPM }),
      'gemini',
      'install',
    );
    expect(plan).toMatchObject({
      how: 'its npm package, from Google',
      command: 'npm install -g @google/gemini-cli@latest',
      where: '/usr/local/bin',
      blocked: null,
    });
    expect(run).toEqual({
      command: '/usr/local/bin/npm',
      args: ['install', '-g', '@google/gemini-cli@latest'],
      pathFirst: ['/usr/local/bin'],
    });
  });

  it('never needs admin rights: a folder npm may not write is left to the user', async () => {
    const { plan, run } = await planInstall(
      probe({
        npm: { ...NPM, prefix: '/usr' },
        writable: (path) => !path.startsWith('/usr'),
      }),
      'gemini',
      'install',
    );
    expect(run).toBeUndefined();
    expect(plan.blocked).toContain(
      'npm puts programs in /usr, which needs admin rights',
    );
    expect(plan.manual).toBe('npm install -g @google/gemini-cli@latest');
  });

  it('asks for Node.js when there is no npm', async () => {
    const { plan } = await planInstall(probe({}), 'gemini', 'install');
    expect(plan.blocked).toContain('Node.js 20 or later');
    expect(plan.command).toBeNull();
  });

  it('updates Claude Code with its own update, however it was installed', async () => {
    const { plan, run } = await planInstall(
      probe({
        installed: { claude: '/home/ada/.local/share/claude/versions/2.1.3' },
      }),
      'claude',
      'update',
    );
    expect(plan.command).toBe('claude update');
    expect(run).toEqual({
      command: '/home/ada/.local/share/claude/versions/2.1.3',
      args: ['update'],
      pathFirst: [],
    });
  });

  it('updates a tool the way it was installed', async () => {
    const npmCodex = await planInstall(
      probe({
        npm: NPM,
        installed: {
          codex:
            '/usr/local/lib/node_modules/@openai/codex/vendor/x86_64-unknown-linux-musl/bin/codex',
        },
      }),
      'codex',
      'update',
    );
    expect(npmCodex.plan.command).toBe('npm install -g @openai/codex@latest');
    const scriptCodex = await planInstall(
      probe({
        programs: UNIX,
        installed: {
          codex: '/home/ada/.codex/packages/standalone/releases/1/bin/codex',
        },
      }),
      'codex',
      'update',
    );
    expect(scriptCodex.plan.command).toBe(
      'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    );
    const brewGemini = await planInstall(
      probe({
        installed: {
          gemini: '/opt/homebrew/Cellar/gemini-cli/0.73.0/libexec/bin/gemini',
        },
      }),
      'gemini',
      'update',
    );
    expect(brewGemini.run).toBeUndefined();
    expect(brewGemini.plan.manual).toBe('brew upgrade gemini-cli');
  });

  it('has nothing to update for a tool that is not installed', async () => {
    const { plan, run } = await planInstall(probe({}), 'codex', 'update');
    expect(run).toBeUndefined();
    expect(plan.blocked).toBe(
      'Codex is not installed on this computer, so there is nothing to update.',
    );
  });
});
