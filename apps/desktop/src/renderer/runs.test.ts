import type { AgentRun, RunEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { RunEvents, RunList, prettyInput, toolSummary } from './runs.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';

function note(id: number): RunEvent {
  return {
    id,
    runId: RUN,
    at: '2026-12-09T10:00:00.000Z',
    kind: 'note',
    text: `n${id}`,
  };
}

function run(
  updatedAt: string,
  status: AgentRun['status'] = 'running',
): AgentRun {
  return {
    id: RUN,
    projectId: null,
    taskId: null,
    folder: '/work',
    title: 'Fix it',
    model: null,
    permissionMode: 'acceptEdits',
    status,
    sessionId: null,
    error: null,
    costUsd: null,
    pending: [],
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt,
    endedAt: null,
  };
}

describe('toolSummary', () => {
  it('shows the command, file or pattern a tool works on', () => {
    expect(toolSummary('Bash', '{"command":"pnpm  test\\n--run"}')).toBe(
      'pnpm test --run',
    );
    expect(
      toolSummary('Edit', '{"old_string":"a","file_path":"src/a.ts"}'),
    ).toBe('src/a.ts');
    expect(toolSummary('mcp__x__y', '{"n":1,"q":"hello"}')).toBe('hello');
    expect(toolSummary('TodoWrite', '{"todos":[]}')).toBe('');
  });

  it('shows input cut short by the host as it came', () => {
    expect(toolSummary('Bash', '{"command":"echo hi')).toBe(
      '{"command":"echo hi',
    );
    expect(prettyInput('{"command":"echo hi')).toBe('{"command":"echo hi');
    expect(
      toolSummary('Bash', `{"command":"${'x'.repeat(400)}"}`),
    ).toHaveLength(161);
  });
});

describe('RunEvents', () => {
  it('takes each event once, in order, though ids skip numbers', () => {
    const events = new RunEvents();
    expect(events.take([note(7), note(3)]).map((e) => e.id)).toEqual([3, 7]);
    expect(events.take([note(7)])).toEqual([]);
    expect(events.take([note(12), note(5)]).map((e) => e.id)).toEqual([12]);
    expect(events.last).toBe(12);
  });

  it('keeps a file written once as written', () => {
    const events = new RunEvents();
    events.takeFiles([{ path: 'b.ts', change: 'written', at: '1' }]);
    events.takeFiles([
      { path: 'b.ts', change: 'edited', at: '2' },
      { path: 'a.ts', change: 'edited', at: '2' },
    ]);
    expect(events.files).toEqual([
      { path: 'a.ts', change: 'edited', at: '2' },
      { path: 'b.ts', change: 'written', at: '2' },
    ]);
  });
});

describe('RunList', () => {
  it('never lets an older copy undo a newer one', () => {
    const list = new RunList();
    expect(list.put(run('2026-12-09T10:00:05.000Z', 'done'))).toBe(true);
    expect(list.put(run('2026-12-09T10:00:01.000Z', 'running'))).toBe(false);
    expect(list.get(RUN)?.status).toBe('done');
    expect(list.shown('other')).toEqual([]);
  });
});
