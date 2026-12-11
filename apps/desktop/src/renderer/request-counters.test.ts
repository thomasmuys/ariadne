import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

// Lints text as if it were this renderer file, with the repository's config.
// The rule reads only syntax, so the type-aware rules stay off: building the
// renderer's whole program for them took ten seconds.
const AS = new URL('./latest-answer.ts', import.meta.url).pathname;
const eslint = new ESLint({
  cwd: new URL('../../../..', import.meta.url).pathname,
  overrideConfig: tseslint.configs.disableTypeChecked,
});

async function counters(code: string): Promise<number[]> {
  const [result] = await eslint.lintText(code, { filePath: AS });
  const lines = (result?.messages ?? [])
    .filter((m) => m.message.includes('latestAnswer()'))
    .map((m) => m.line);
  return [...new Set(lines)];
}

describe('the lint rule against request counters', () => {
  it('refuses counters written by hand, by name or by shape', async () => {
    const code = [
      'let sequence = 0;',
      'let opened = 0;',
      'let loads = 0;',
      'const seq = { list: 0 };',
      'export function bump(): boolean {',
      '  sequence += 1;', // 6
      '  opened += 1;', // 7
      '  seq.list++;', // 8
      '  const mine = ++loads;', // 9
      '  return mine === loads && sequence > opened;',
      '}',
    ].join('\n');
    expect(await counters(code)).toEqual([6, 7, 8, 9]);
  }, 60_000);

  it('leaves ids, loop indexes and look-alike names alone', async () => {
    const code = [
      'let nextId = 0;',
      'let subsequence = 0;',
      'export function other(items: string[]): string {',
      '  const id = `row-${nextId++}`;',
      '  const first = nextId++;',
      '  for (let i = 0; i < items.length; i++) subsequence += 1;',
      '  return `${id}${first}${subsequence}`;',
      '}',
    ].join('\n');
    expect(await counters(code)).toEqual([]);
  }, 60_000);
});
