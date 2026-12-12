// @vitest-environment happy-dom
import type { AgentRun, HostEvent, RunLimit } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { createRunLimitLine, runLimitText } from './run-limit-line.ts';

const NOW = new Date('2026-12-11T16:58:00');
const RESET = new Date('2026-12-11T18:30:00').toISOString();

describe('runLimitText', () => {
  it('says which limit stopped the run and when to reply', () => {
    const limit: RunLimit = { tool: 'claude', window: 'Week', resetsAt: RESET };
    expect(runLimitText(limit, NOW)).toMatch(
      /^Usage limit reached: Week\. Resets today [^;]+; reply then to continue\.$/,
    );
    expect(runLimitText(limit, new Date('2026-12-11T19:00:00'))).toMatch(
      /^Usage limit reached: Week\. It reset today [^:]+:[^:]+: reply to continue\.$/,
    );
    expect(runLimitText({ ...limit, resetsAt: null }, NOW)).toBe(
      'Usage limit reached: Week. Reply once it resets to continue.',
    );
  });
});

describe('createRunLimitLine', () => {
  const run = (status: AgentRun['status'], id = 'r1') =>
    ({ id, status, harness: 'claude' }) as AgentRun;

  function host() {
    const asked: string[] = [];
    let listener: (event: HostEvent) => void = () => {};
    const api = {
      call: (_method: string, { id }: { id: string }) => {
        asked.push(id);
        return Promise.resolve<RunLimit | null>(
          id === 'r1'
            ? { tool: 'claude', window: 'Five hours', resetsAt: RESET }
            : null,
        );
      },
      onHostEvent: (on: (event: HostEvent) => void) => {
        listener = on;
        return () => {};
      },
    } as unknown as Parameters<typeof createRunLimitLine>[0]['api'];
    const changed = () =>
      listener({
        type: 'event',
        event: 'usage.limitsChanged',
        data: { at: NOW.toISOString() },
      });
    return { api, asked, changed };
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('shows the limit of a failed run, once per run, and nothing for others', async () => {
    const { api, asked, changed } = host();
    const line = createRunLimitLine({ api, now: () => NOW });
    line.show(run('running'));
    expect(asked).toEqual([]);
    line.show(run('failed'));
    line.show(run('failed'));
    await settled();
    expect(asked).toEqual(['r1']);
    expect(line.element.hidden).toBe(false);
    expect(line.element.textContent).toMatch(
      /^Usage limit reached: Five hours\./,
    );
    changed();
    await settled();
    expect(asked).toEqual(['r1', 'r1']);
    line.show(run('failed', 'r2'));
    await settled();
    expect(line.element.hidden).toBe(true);
    line.show({ ...run('failed', 'r3'), harness: 'gemini' });
    expect(asked).toEqual(['r1', 'r1', 'r2']);
  });
});
