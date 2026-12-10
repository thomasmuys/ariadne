import { describe, expect, it } from 'vitest';
import { findLines, MAX_LINE_CHARS } from './lines.ts';

describe('findLines', () => {
  it('finds every line holding the query, ignoring case, with marks', () => {
    const text =
      'void Start()\r\n{\r\n  SpawnWave(); spawnwave();\r\n}\r\nwave';
    expect(findLines(text, 'spawnWave', 5)).toEqual({
      lines: [
        {
          line: 3,
          text: '  SpawnWave(); spawnwave();',
          marks: [
            { start: 2, end: 11 },
            { start: 15, end: 24 },
          ],
        },
      ],
      more: false,
    });
  });

  it('stops at `max` lines and says more are there', () => {
    const { lines, more } = findLines('ab1\nab2\nab3', 'ab', 2);
    expect(lines.map((l) => l.line)).toEqual([1, 2]);
    expect(more).toBe(true);
  });

  it('takes the query as written, never as a pattern', () => {
    expect(findLines('a.b\naxb', 'a.b', 5).lines.map((l) => l.line)).toEqual([
      1,
    ]);
    expect(findLines('(x', '(x', 5).lines).toHaveLength(1);
  });

  it('cuts a long line around its first match', () => {
    const line = `${'a'.repeat(1000)}needle${'b'.repeat(1000)}`;
    const [found] = findLines(line, 'needle', 1).lines;
    expect(found?.text).toHaveLength(MAX_LINE_CHARS);
    expect(found?.text.slice(60, 66)).toBe('needle');
    expect(found?.marks).toEqual([{ start: 60, end: 66 }]);
  });
});
