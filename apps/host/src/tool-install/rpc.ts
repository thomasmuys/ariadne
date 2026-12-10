import type { InstallTool, RpcMethodName } from '@ariadne/contracts';
import { acpAccess } from '../acp/acp-access.ts';
import { acpEnv, GEMINI_CLI } from '../acp/acp-agents.ts';
import type { AgentProgram } from '../acp/acp-program.ts';
import { claudeEnv } from '../claude-code/claude-code.ts';
import { claudeAccess } from '../claude-code/claude-complete.ts';
import { codexAccess, codexEnv } from '../codex/codex.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { programVersion } from '../installed-program.ts';
import { computerProbe } from './install-probe.ts';
import { runInstaller } from './install-run.ts';
import { ToolInstaller } from './installer.ts';

/**
 * Installing and updating AI tools from Settings › AI › Connections. Each
 * tool is found the way Settings' check finds it, so a tool installed here
 * shows up there on the next check without a restart.
 */
export function toolInstallFeature({
  clients,
}: HostContext): HostFeature<
  Extract<RpcMethodName, 'connections.installPlan' | 'connections.install'>
> {
  const programs = installedPrograms();
  // Installers need none of the AI keys the tools must never see.
  const env = acpEnv(codexEnv(claudeEnv(process.env)));
  delete env['CLAUDE_AGENT_SDK_CLIENT_APP'];
  const installer = new ToolInstaller({
    probe: computerProbe(async (tool) => {
      const program = await programs[tool]();
      return program && (program.args[0] ?? program.command);
    }, env),
    run: runInstaller,
    version: async (tool) => {
      const program = await programs[tool]();
      return program
        ? programVersion(program.command, program.args, env)
        : undefined;
    },
    output: (tool, text) =>
      clients.broadcast({
        type: 'event',
        event: 'connections.installOutput',
        data: { tool, text },
      }),
    done: (tool, result) =>
      clients.broadcast({
        type: 'event',
        event: 'connections.installDone',
        data: { tool, result },
      }),
    env,
  });
  return {
    handlers: {
      'connections.installPlan': ({ tool, action }) =>
        installer.plan(tool, action),
      'connections.install': async ({ tool, action }) =>
        (await installer.start(tool, action)).plan,
    },
    close: () => {
      installer.close();
      return Promise.resolve();
    },
  };
}

/** How to find each tool's program, as Settings' check does. */
function installedPrograms(): Record<
  InstallTool,
  () => Promise<AgentProgram | undefined>
> {
  const claude = claudeAccess();
  const codex = codexAccess();
  const gemini = acpAccess(GEMINI_CLI);
  const plain = (path: string | undefined) =>
    path === undefined ? undefined : { command: path, args: [] };
  return {
    claude: async () => plain(await claude.claudePath()),
    codex: async () => plain(await codex.path()),
    gemini: () => gemini.find(),
  };
}
