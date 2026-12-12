import { MAX_TOLD_FILES, type RunHarness } from '@ariadne/contracts';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/*
 * The instruction files in a repository that each agent reads on its own,
 * so What it was told can list them. Checked against each tool's docs on
 * 2026-12-12: Claude Code reads CLAUDE.md, or AGENTS.md when the project has
 * no CLAUDE.md (since 2.1.277:
 * https://claude.com/changelog/claude-code-reads-agents-md),
 * Codex AGENTS.override.md in place of AGENTS.md in each folder, Gemini CLI
 * GEMINI.md, Antigravity CLI GEMINI.md and AGENTS.md, and Copilot CLI
 * AGENTS.md, .github/copilot-instructions.md, CLAUDE.md and GEMINI.md.
 * Each reads them in the folder it works in and every folder above it up
 * to the repository's top.
 */

/** Per agent, the names it looks for in each folder, as groups: the first of a group found counts. */
const NAMES: Record<RunHarness, readonly (readonly string[])[]> = {
  claude: [['CLAUDE.md'], ['.claude/CLAUDE.md'], ['CLAUDE.local.md']],
  codex: [['AGENTS.override.md', 'AGENTS.md']],
  // Ariadne adds AGENTS.md to Gemini CLI's context files for runs
  // (`geminiRunEnv`), so it follows the file as the other agents do.
  gemini: [['GEMINI.md'], ['AGENTS.md']],
  antigravity: [['GEMINI.md'], ['AGENTS.md']],
  copilot: [
    ['AGENTS.md'],
    ['.github/copilot-instructions.md'],
    ['CLAUDE.md'],
    ['GEMINI.md'],
  ],
};

/** What an agent reads when it finds none of its own files at all. */
const FALLBACK: Partial<Record<RunHarness, readonly (readonly string[])[]>> = {
  claude: [['AGENTS.md']],
};

/** Most folders looked at above the one the agent works in. */
const MAX_DEPTH = 30;

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * The folders from the repository's top down to `folder`; only `folder`
 * when it is in no repository.
 */
export function foldersDown(folder: string): string[] {
  const up: string[] = [];
  let at = folder;
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    up.push(at);
    if (existsSync(join(at, '.git'))) return up.reverse();
    const parent = dirname(at);
    if (parent === at) break;
    at = parent;
  }
  return [folder];
}

/**
 * The instruction files agent `harness` reads on its own when it works in
 * `folder`, from the repository's top down, as paths from that top
 * (`/`-separated), at most `MAX_TOLD_FILES`.
 */
export function agentFiles(harness: RunHarness, folder: string): string[] {
  const found = filesIn(foldersDown(folder), NAMES[harness]);
  const fallback = FALLBACK[harness];
  if (found.length === 0 && fallback)
    return filesIn(foldersDown(folder), fallback);
  return found;
}

/** The first of each group of `names` in each of `folders`, from the first. */
function filesIn(
  folders: string[],
  names: readonly (readonly string[])[],
): string[] {
  const top = folders[0] ?? '';
  const found: string[] = [];
  for (const at of folders)
    for (const group of names) {
      const name = group.find((each) => isFile(join(at, each)));
      if (name !== undefined)
        found.push(relative(top, join(at, name)).split(sep).join('/'));
    }
  return found.slice(0, MAX_TOLD_FILES);
}
