import { RpcMethods } from '@ariadne/contracts';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUGGEST_MEMORY } from '../conversations/memory-tool.ts';
import { AI_COVERAGE, coverage } from './coverage.ts';

/** User actions AI can do today, and those it can't yet: a floor and a ceiling. */
const COVERED = 82;
const GAPS = 97;

/** Every MCP tool the host registers, read from its sources. */
function registeredTools(): Set<string> {
  const root = join(import.meta.dirname, '..');
  const names = new Set<string>([SUGGEST_MEMORY]);
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' });
  for (const file of files) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const source = readFileSync(join(root, file), 'utf8');
    for (const match of source.matchAll(/registerTool\(\s*'([a-z_]+)'/g))
      names.add(match[1]!);
  }
  return names;
}

describe('what AI can do of what the app can do', () => {
  it('says for every host method whether AI can use it', () => {
    const missing = Object.keys(RpcMethods).filter(
      (method) => !(method in AI_COVERAGE),
    );
    // A new method: add it to AI_COVERAGE with the tools that do it, or
    // as a gap, userOnly or plumbing (see coverage.ts).
    expect(missing).toEqual([]);
    const gone = Object.keys(AI_COVERAGE).filter(
      (method) => !(method in RpcMethods),
    );
    expect(gone).toEqual([]);
  });

  it('names only tools that exist', () => {
    const known = registeredTools();
    expect(known.size).toBeGreaterThan(50);
    const unknown = Object.values(AI_COVERAGE)
      .flatMap((reach) => (reach.kind === 'tools' ? reach.tools : []))
      .filter((tool) => !known.has(tool));
    expect(unknown).toEqual([]);
  });

  it('never covers less than it did', () => {
    const { covered, gaps } = coverage();
    // Raise these as gaps close; a pull request may never lower them.
    expect(covered).toBeGreaterThanOrEqual(COVERED);
    expect(gaps).toBeLessThanOrEqual(GAPS);
  });
});
