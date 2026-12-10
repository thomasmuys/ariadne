import type { RunEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { TimelineRows, type TimelineRow } from './timeline-rows.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';
const at = '2026-12-09T10:00:00.000Z';

const text = (id: number): RunEvent => ({
  id,
  runId: RUN,
  at,
  kind: 'text',
  text: `t${id}`,
});
const call = (id: number, toolUseId: string): RunEvent => ({
  id,
  runId: RUN,
  at,
  kind: 'tool',
  toolUseId,
  name: 'Bash',
  input: '{}',
});
const output = (id: number, toolUseId: string): RunEvent => ({
  id,
  runId: RUN,
  at,
  kind: 'toolResult',
  toolUseId,
  text: `out${id}`,
  isError: false,
});

/** Each row as its key and, for tools, the ids of its results. */
function shape(rows: readonly TimelineRow[]): string[] {
  return rows.map((row) =>
    row.kind === 'tool'
      ? `${row.key}${row.call ? '' : '?'}:${row.results.map((r) => r.id).join(',')}`
      : row.key,
  );
}

describe('TimelineRows', () => {
  it('puts a tool’s results under its call', () => {
    const rows = new TimelineRows();
    expect(rows.append([text(1), call(2, 'a'), output(3, 'a')])).toEqual([]);
    expect(shape(rows.rows)).toEqual(['1', '2:3']);
    const grown = rows.append([output(4, 'a'), text(5)]);
    expect(grown.map((row) => row.key)).toEqual(['2']);
    expect(shape(rows.rows)).toEqual(['1', '2:3,4', '5']);
  });

  it('shows a result alone until an older page brings its call', () => {
    const rows = new TimelineRows();
    rows.append([output(10, 'a'), text(11), output(12, 'b')]);
    expect(shape(rows.rows)).toEqual(['10?:10', '11', '12?:12']);
    rows.prepend([text(1), call(2, 'a')]);
    expect(shape(rows.rows)).toEqual(['1', '2:10', '11', '12?:12']);
    // A later result of the same call lands under it.
    rows.append([output(13, 'a')]);
    expect(shape(rows.rows)).toEqual(['1', '2:10,13', '11', '12?:12']);
  });

  it('keeps a call’s results together across three pages', () => {
    const rows = new TimelineRows();
    rows.append([output(30, 'a'), text(31)]);
    rows.prepend([output(20, 'a'), text(21)]);
    expect(shape(rows.rows)).toEqual(['20?:20,30', '21', '31']);
    rows.prepend([call(10, 'a')]);
    expect(shape(rows.rows)).toEqual(['10:20,30', '21', '31']);
  });

  it('gives a new array of rows after each change', () => {
    const rows = new TimelineRows();
    const before = rows.rows;
    rows.append([text(1)]);
    expect(rows.rows).not.toBe(before);
  });
});
