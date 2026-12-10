import { describe, expect, it } from 'vitest';
import { splitDiff } from './diff.ts';

describe('splitDiff', () => {
  it('splits a diff by file and marks each line', () => {
    const parts = splitDiff(
      [
        'diff --git a/a.ts b/a.ts',
        'index 1..2 100644',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1,2 +1,2 @@',
        ' keep',
        '-old',
        '+new',
        'diff --git a/docs/x b/c.md b/docs/x b/c.md',
        'new file mode 100644',
        '@@ -0,0 +1 @@',
        '+hello',
        '',
      ].join('\n'),
    );
    expect(parts.map((part) => part.path)).toEqual(['a.ts', 'docs/x b/c.md']);
    expect(parts[0]!.lines.map((line) => line.kind)).toEqual([
      'meta',
      'meta',
      'meta',
      'hunk',
      'context',
      'remove',
      'add',
    ]);
    expect(parts[1]!.lines.at(-1)).toEqual({ kind: 'add', text: '+hello' });
    expect(splitDiff('')).toEqual([]);
  });
});
