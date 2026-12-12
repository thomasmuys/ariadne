import type { AddedConnection } from '@ariadne/contracts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { copilotHome } from '../../acp/copilot-settings.ts';
import { DEFAULT_FOLDERS } from '../../ai/added-connections.ts';
import type { LogRoot } from './protocol.ts';

/**
 * Every folder whose logs tell of use outside Ariadne: each tool's own
 * folder (its first connection) and the sign-in folder of every
 * connection the user added, whichever identity uses it. Gemini CLI's
 * folder is the home it keeps `.gemini` in; Antigravity CLI keeps its
 * conversations in the home folder's `.gemini` whatever Ariadne sets.
 */
export function logRoots(added: readonly AddedConnection[]): LogRoot[] {
  const home = homedir();
  const roots: LogRoot[] = [
    { tool: 'claude', connection: 'claude', folder: DEFAULT_FOLDERS.claude() },
    { tool: 'codex', connection: 'codex', folder: DEFAULT_FOLDERS.codex() },
    { tool: 'gemini', connection: 'gemini', folder: DEFAULT_FOLDERS.gemini() },
    { tool: 'antigravity', connection: 'antigravity', folder: home },
    {
      tool: 'copilot',
      connection: 'copilot',
      folder: copilotHome(home, process.env),
    },
  ];
  // Claude Code also keeps its logs under the XDG config folder.
  if (process.env['CLAUDE_CONFIG_DIR'] === undefined)
    roots.push({
      tool: 'claude',
      connection: 'claude',
      folder: join(home, '.config', 'claude'),
    });
  for (const connection of added)
    roots.push({
      tool: connection.harness,
      connection: connection.id,
      folder: connection.folder,
    });
  return roots;
}
