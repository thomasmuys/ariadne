import { splitDiff } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  edgeLine,
  selectedRange,
  selectionPlace,
  stepLine,
} from './line-selection.ts';

const [part] = splitDiff(
  [
    'diff --git a/a.ts b/a.ts',
    '@@ -1,2 +1,2 @@',
    ' keep',
    '-old',
    '+new',
    '@@ -9 +9 @@',
    ' far',
  ].join('\n'),
);

describe('line selection', () => {
  it('steps over hunk headers and stops at either end', () => {
    expect(edgeLine(part!, 'start', 6)).toBe(1);
    expect(edgeLine(part!, 'end', 6)).toBe(5);
    expect(stepLine(part!, 3, 1, 6)).toBe(5);
    expect(stepLine(part!, 5, 1, 6)).toBe(5);
    expect(stepLine(part!, 1, -1, 6)).toBe(1);
    // Only the lines drawn count.
    expect(edgeLine(part!, 'end', 4)).toBe(3);
  });

  it('turns lines picked either way into a comment place', () => {
    const picked = { file: 0, anchor: 3, focus: 2 };
    expect(selectedRange(picked)).toEqual([2, 3]);
    expect(selectionPlace(part!, picked)).toEqual({
      path: 'a.ts',
      from: { side: 'old', line: 2 },
      to: { side: 'new', line: 2 },
    });
  });
});
