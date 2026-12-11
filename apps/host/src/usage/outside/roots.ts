import type { AddedConnection } from '@ariadne/contracts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_FOLDERS } from '../../ai/added-connections.ts';
import type { LogRoot, LogTool } from './protocol.ts';

const TOOLS: readonly LogTool[] = ['claude', 'codex'];

/**
 * Every sign-in folder whose logs tell of use outside Ariadne: each tool's
 * own folder (its first connection) and the folder of every connection
 * the user added, whichever identity uses it.
 */
export function logRoots(added: readonly AddedConnection[]): LogRoot[] {
  const roots: LogRoot[] = TOOLS.map((tool) => ({
    tool,
    connection: tool,
    folder: DEFAULT_FOLDERS[tool](),
  }));
  // Claude Code also keeps its logs under the XDG config folder.
  if (process.env['CLAUDE_CONFIG_DIR'] === undefined)
    roots.push({
      tool: 'claude',
      connection: 'claude',
      folder: join(homedir(), '.config', 'claude'),
    });
  for (const connection of added)
    if (connection.harness === 'claude' || connection.harness === 'codex')
      roots.push({
        tool: connection.harness,
        connection: connection.id,
        folder: connection.folder,
      });
  return roots;
}
