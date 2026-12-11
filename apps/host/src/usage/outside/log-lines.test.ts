import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readLogPart } from './log-lines.ts';

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-log-lines-'));
  file = join(dir, 'log.jsonl');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const texts = (part: ReturnType<typeof readLogPart>) =>
  part.lines.map((line) => [line.text, line.at]);

describe('reading log lines', () => {
  it('reads whole lines from where the last read ended', () => {
    writeFileSync(file, 'one\ntwo\nthr');
    const first = readLogPart(file, { from: 0, budget: 1_000 });
    expect(texts(first)).toEqual([
      ['one', 0],
      ['two', 4],
    ]);
    // The line still being written waits.
    expect(first.end).toBe(8);
    appendFileSync(file, 'ee\n');
    const second = readLogPart(file, { from: first.end, budget: 1_000 });
    expect(texts(second)).toEqual([['three', 8]]);
    expect(second.end).toBe(14);
  });

  it('skips and counts a line past the cap, once it ends', () => {
    const long = 'x'.repeat(5_000);
    writeFileSync(file, `before\n${long}`);
    const writing = readLogPart(file, { from: 0, budget: 100, maxLine: 1_000 });
    expect(texts(writing)).toEqual([['before', 0]]);
    expect(writing.tooLong).toBe(0);
    appendFileSync(file, `\nafter\n`);
    const done = readLogPart(file, {
      from: writing.end,
      budget: 100,
      maxLine: 1_000,
    });
    expect(texts(done)).toEqual([['after', 5_008]]);
    expect(done.tooLong).toBe(1);
    expect(done.end).toBe(5_014);
  });

  it('stops near its budget, at the end of a line', () => {
    writeFileSync(file, 'a'.repeat(99) + '\n' + 'b'.repeat(99) + '\n');
    const part = readLogPart(file, { from: 0, budget: 10 });
    // One chunk is read whole, so both lines come; the end is a line's.
    expect(part.end % 100).toBe(0);
    expect(part.lines.length).toBeGreaterThan(0);
  });
});
