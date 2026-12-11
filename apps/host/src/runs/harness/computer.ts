import type { RunHarness } from '@ariadne/contracts';
import { acpAccess, type AcpStart } from '../../acp/acp-access.ts';
import {
  ANTIGRAVITY_CLI,
  COPILOT_CLI,
  GEMINI_CLI,
} from '../../acp/acp-agents.ts';
import type { CodexAccess } from '../../codex/codex.ts';
import { AcpHarness } from './acp.ts';
import type { ClaudeHarness } from './claude.ts';
import { CodexHarness } from './codex.ts';
import type { Harness } from './harness.ts';

/** The harnesses of runs that work on this computer, one per agent. */
export function computerHarnesses(
  claude: ClaudeHarness,
  codex: CodexAccess,
  acp: AcpStart,
): Record<RunHarness, Harness> {
  return {
    claude,
    codex: new CodexHarness(codex),
    gemini: new AcpHarness(acpAccess(GEMINI_CLI, acp)),
    antigravity: new AcpHarness(acpAccess(ANTIGRAVITY_CLI, acp)),
    copilot: new AcpHarness(acpAccess(COPILOT_CLI, acp)),
  };
}
