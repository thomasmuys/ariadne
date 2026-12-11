import { describe, expect, it } from 'vitest';
import {
  diffLineRef,
  diffLinesLabel,
  findDiffLine,
  splitDiff,
} from './run-diff.ts';

const DIFF = [
  'diff --git a/a.ts b/a.ts',
  'index 1..2 100644',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -10,3 +10,3 @@ function a() {',
  ' keep',
  '-old',
  '+new',
  ' tail',
  '@@ -40 +40,2 @@',
  ' end',
  '+more',
  '\\ No newline at end of file',
  'diff --git a/docs/x b/c.md b/docs/x b/c.md',
  'new file mode 100644',
  '@@ -0,0 +1 @@',
  '+hello',
  '',
].join('\n');

describe('splitDiff', () => {
  it('splits a diff by file and marks each line', () => {
    const parts = splitDiff(DIFF);
    expect(parts.map((part) => part.path)).toEqual(['a.ts', 'docs/x b/c.md']);
    expect(parts[0]!.lines.map((line) => line.kind)).toEqual([
      'meta',
      'meta',
      'meta',
      'hunk',
      'context',
      'remove',
      'add',
      'context',
      'hunk',
      'context',
      'add',
      'meta',
    ]);
    expect(parts[1]!.lines.at(-1)).toEqual({
      kind: 'add',
      text: '+hello',
      old: null,
      new: 1,
    });
    expect(splitDiff('')).toEqual([]);
  });

  it('numbers lines in the file before and after', () => {
    const [part] = splitDiff(DIFF);
    const numbers = part!.lines.map((line) => [line.old, line.new]);
    expect(numbers.slice(4)).toEqual([
      [10, 10],
      [11, null],
      [null, 11],
      [12, 12],
      [null, null],
      [40, 40],
      [null, 41],
      [null, null],
    ]);
  });
});

describe('diff line refs', () => {
  it('points at the line after the change, or before for a removed one', () => {
    const [part] = splitDiff(DIFF);
    const refs = part!.lines.map(diffLineRef);
    expect(refs[3]).toBeNull();
    expect(refs[5]).toEqual({ side: 'old', line: 11 });
    expect(refs[6]).toEqual({ side: 'new', line: 11 });
    expect(findDiffLine(part!, { side: 'new', line: 41 })).toBe(10);
    expect(findDiffLine(part!, { side: 'old', line: 12 })).toBe(-1);
  });

  it('names one line, a range and a range across sides', () => {
    const line = (side: 'old' | 'new', n: number) => ({ side, line: n });
    expect(diffLinesLabel(line('new', 4), line('new', 4))).toBe('line 4');
    expect(diffLinesLabel(line('new', 4), line('new', 9))).toBe('lines 4–9');
    expect(diffLinesLabel(line('old', 2), line('old', 3))).toBe(
      'old lines 2–3',
    );
    expect(diffLinesLabel(line('old', 7), line('new', 9))).toBe(
      'old line 7 to line 9',
    );
  });
});
