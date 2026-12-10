import type {
  InstallAction,
  InstallResult,
  InstallTool,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { InstallProbe } from './install-plan.ts';
import type { InstallRun } from './install-run.ts';
import { ToolInstaller, type InstallerParts } from './installer.ts';

/** A Linux computer with what the installer scripts need, and npm. */
const PROBE: InstallProbe = {
  platform: 'linux',
  env: {},
  home: '/home/ada',
  firstRunnable: (candidates) => Promise.resolve(candidates[0]),
  installed: (tool) =>
    Promise.resolve(
      tool === 'claude' ? '/home/ada/.local/bin/claude' : undefined,
    ),
  npm: () => Promise.resolve(undefined),
  writable: () => Promise.resolve(true),
};

function installer(
  parts: Partial<InstallerParts> & { ended?: InstallRun } = {},
) {
  const heard: { tool: InstallTool; text: string }[] = [];
  const done: { tool: InstallTool; result: InstallResult }[] = [];
  const started: string[] = [];
  const tool = new ToolInstaller({
    probe: PROBE,
    run: (install, options) => {
      started.push(install.args.join(' '));
      options.onOutput('Downloading\n');
      return Promise.resolve(
        parts.ended ?? { code: 0, failure: undefined, log: 'Downloading\n' },
      );
    },
    version: () => Promise.resolve('0.180.0'),
    output: (tool, text) => heard.push({ tool, text }),
    done: (tool, result) => done.push({ tool, result }),
    env: {},
    ...parts,
  });
  /** Starts an install and waits for its result. */
  const install = async (name: InstallTool, action: InstallAction) =>
    (await tool.start(name, action)).finished;
  return { tool, heard, done, started, install };
}

describe('ToolInstaller', () => {
  it('runs the plan, tells clients what it prints, and how it ended', async () => {
    const { tool, heard, done, started } = installer();
    const { plan, finished } = await tool.start('codex', 'install');
    expect(plan.command).toBe(
      'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    );
    const result = {
      ok: true,
      text: 'Codex 0.180.0 is installed.',
      version: '0.180.0',
      log: 'Downloading\n',
    };
    expect(await finished).toEqual(result);
    expect(started).toEqual([
      '-o pipefail -c curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    ]);
    expect(heard).toEqual([{ tool: 'codex', text: 'Downloading\n' }]);
    await Promise.resolve();
    expect(done).toEqual([{ tool: 'codex', result }]);
  });

  it('runs nothing for a blocked plan and says why', async () => {
    const { tool, started } = installer();
    await expect(tool.start('gemini', 'install')).rejects.toThrow(
      'Gemini CLI installs with npm',
    );
    expect(started).toEqual([]);
  });

  it('installs one tool once at a time', async () => {
    let finish: (run: InstallRun) => void = () => undefined;
    const { tool } = installer({
      run: () => new Promise((resolve) => (finish = resolve)),
    });
    const first = await tool.start('claude', 'install');
    await expect(tool.start('claude', 'install')).rejects.toThrow(
      'Claude Code is already being installed.',
    );
    finish({ code: 0, failure: undefined, log: '' });
    expect((await first.finished).ok).toBe(true);
    // Once done, it may run again.
    const again = await tool.start('claude', 'install');
    finish({ code: 0, failure: undefined, log: '' });
    expect((await again.finished).ok).toBe(true);
  });

  it('says how an installer failed, and keeps what it printed', async () => {
    const { install } = installer({
      ended: { code: 1, failure: undefined, log: 'curl: (6) no host\n' },
    });
    expect(await install('claude', 'install')).toEqual({
      ok: false,
      text: 'The installer stopped with an error (exit code 1). What it printed is below.',
      version: null,
      log: 'curl: (6) no host\n',
    });
  });

  it('says where to look when the tool is not found afterwards', async () => {
    const { install } = installer({
      version: () => Promise.resolve(undefined),
    });
    const result = await install('codex', 'install');
    expect(result.ok).toBe(false);
    expect(result.text).toContain('/home/ada/.local/bin');
  });

  it('cuts long output into events the contract allows', async () => {
    const { install, heard } = installer({
      run: (_install, options) => {
        options.onOutput('x'.repeat(9000));
        return Promise.resolve({ code: 0, failure: undefined, log: '' });
      },
    });
    await install('claude', 'install');
    expect(heard.map((event) => event.text.length)).toEqual([4000, 4000, 1000]);
  });

  it('runs the plan the user was shown, without planning again', async () => {
    let plans = 0;
    const { tool } = installer({
      probe: {
        ...PROBE,
        firstRunnable: (candidates) => {
          plans += 1;
          return Promise.resolve(candidates[0]);
        },
      },
    });
    const shown = await tool.plan('codex', 'install');
    const counted = plans;
    const { plan, finished } = await tool.start('codex', 'install');
    await finished;
    expect(plan).toEqual(shown);
    expect(plans).toBe(counted);
  });

  it('says so when an update leaves the same version found', async () => {
    const { install } = installer({
      version: () => Promise.resolve('2.1.3'),
    });
    const result = await install('claude', 'update');
    expect(result.ok).toBe(false);
    expect(result.text).toContain('still finds Claude Code 2.1.3');
  });

  it('reports an update that moved the version on', async () => {
    let version = '2.1.3';
    const { install } = installer({
      version: () => Promise.resolve(version),
      run: () => {
        version = '2.1.10';
        return Promise.resolve({ code: 0, failure: undefined, log: '' });
      },
    });
    expect((await install('claude', 'update')).text).toBe(
      'Claude Code is at version 2.1.10 now.',
    );
  });
});
