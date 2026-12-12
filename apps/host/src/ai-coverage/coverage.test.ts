import { RpcMethods } from '@ariadne/contracts';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AI_COVERAGE, coverage } from './coverage.ts';

/**
 * User actions AI can do today, and those it can't yet. Both must match:
 * closing a gap raises COVERED and lowers GAPS here; a new gap raises GAPS
 * in the same pull request, which says why and lists it in the depth epic.
 */
const COVERED = 103;
const GAPS = 100;

/**
 * Every MCP tool the host registers, read from its sources: the servers
 * register tools only when their stores are given, so a live list would
 * need every store.
 */
function registeredTools(): Set<string> {
  const root = join(import.meta.dirname, '..');
  const names = new Set<string>();
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' });
  for (const file of files) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const source = readFileSync(join(root, file), 'utf8');
    for (const match of source.matchAll(/registerTool\(\s*'([a-z0-9_]+)'/g))
      names.add(match[1]!);
  }
  return names;
}

describe('what AI can do of what the app can do', () => {
  it('says for every host method whether AI can use it', () => {
    // Typecheck catches this too; the test names the methods.
    const listed: Record<string, unknown> = AI_COVERAGE;
    const missing = Object.keys(RpcMethods).filter(
      (method) => !(method in listed),
    );
    expect(missing).toEqual([]);
    const gone = Object.keys(listed).filter(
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

  it('keeps its counts current', () => {
    const { covered, gaps } = coverage();
    expect(
      covered,
      `Covered actions are now ${covered}: set COVERED to it (it may only go up).`,
    ).toBe(COVERED);
    expect(
      gaps,
      `Gaps are now ${gaps}: set GAPS to it, and list a new gap in its depth epic.`,
    ).toBe(GAPS);
  });
});
