import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentFiles } from './agent-files.ts';

let top: string;

beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'ariadne-agent-files-'));
  mkdirSync(join(top, '.git'));
  mkdirSync(join(top, 'apps', 'game', '.claude'), { recursive: true });
  mkdirSync(join(top, '.github'));
});

afterEach(() => rmSync(top, { recursive: true, force: true }));

const write = (...path: string[]) =>
  writeFileSync(join(top, ...path), '# Rules');

describe('agentFiles', () => {
  it('lists each agent’s files from the repository’s top down to its folder', () => {
    write('AGENTS.md');
    write('CLAUDE.md');
    write('apps', 'game', 'AGENTS.md');
    write('apps', 'game', '.claude', 'CLAUDE.md');
    write('.github', 'copilot-instructions.md');
    const game = join(top, 'apps', 'game');
    // Claude Code reads AGENTS.md only in a project with no CLAUDE.md.
    expect(agentFiles('claude', game)).toEqual([
      'CLAUDE.md',
      'apps/game/.claude/CLAUDE.md',
    ]);
    expect(agentFiles('codex', game)).toEqual([
      'AGENTS.md',
      'apps/game/AGENTS.md',
    ]);
    // Gemini CLI follows AGENTS.md in runs because Ariadne adds it.
    expect(agentFiles('gemini', game)).toEqual([
      'AGENTS.md',
      'apps/game/AGENTS.md',
    ]);
    expect(agentFiles('copilot', top)).toEqual([
      'AGENTS.md',
      '.github/copilot-instructions.md',
      'CLAUDE.md',
    ]);
  });

  it('falls back to AGENTS.md for Claude Code in a project with no CLAUDE.md', () => {
    write('AGENTS.md');
    expect(agentFiles('claude', top)).toEqual(['AGENTS.md']);
  });

  it('takes Codex’s override in place of AGENTS.md in the same folder', () => {
    write('AGENTS.md');
    write('AGENTS.override.md');
    expect(agentFiles('codex', top)).toEqual(['AGENTS.override.md']);
  });

  it('looks only in the folder when it is in no repository', () => {
    rmSync(join(top, '.git'), { recursive: true });
    write('GEMINI.md');
    const game = join(top, 'apps', 'game');
    write('apps', 'game', 'GEMINI.md');
    expect(agentFiles('gemini', game)).toEqual(['GEMINI.md']);
  });

  it('ignores a folder of that name', () => {
    mkdirSync(join(top, 'CLAUDE.md'));
    expect(agentFiles('claude', top)).toEqual([]);
  });
});
