import { describe, expect, it } from 'vitest';
import { MAX_PLAN_ITEMS, planItems, runPlan } from './run-plan.ts';
import type { RunEvent } from './runs.ts';

const RUN = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-11T10:00:00.000Z';

let next = 1;
const base = () => ({ id: next++, runId: RUN, at: AT });
const said = (text: string): RunEvent => ({ ...base(), kind: 'text', text });
const user = (text: string): RunEvent => ({ ...base(), kind: 'user', text });
const result = (text: string, isError = false): RunEvent => ({
  ...base(),
  kind: 'result',
  text,
  isError,
  turns: 1,
});
const tool = (name: string, input: string): RunEvent => ({
  ...base(),
  kind: 'tool',
  toolUseId: `t${next}`,
  name,
  input,
});

describe('planItems', () => {
  it('takes the steps of a numbered plan, not the details under them', () => {
    const plan = [
      'Plan:',
      '',
      '1. **Add** the `tasks` table',
      '   - with a [link](https://example.com/a) column',
      '   - and an index',
      '2) Show it in the view:',
      '10. Write the guide',
    ].join('\n');
    expect(planItems(plan)).toEqual([
      'Add the tasks table',
      'Show it in the view',
      'Write the guide',
    ]);
  });

  it('reads bullets and task boxes, and skips code blocks', () => {
    const plan = [
      '- [ ] First',
      '* [x] Second',
      '```',
      '- not a step',
      '```',
      '+ Third',
    ].join('\n');
    expect(planItems(plan)).toEqual(['First', 'Second', 'Third']);
  });

  it('finds nothing in plain text or empty items', () => {
    expect(planItems('Nothing to do here.\n-not a list\n- ')).toEqual([]);
    expect(planItems('')).toEqual([]);
  });

  it('caps the number of items and the length of a title', () => {
    const many = Array.from({ length: 150 }, (_, i) => `- Step ${i}`);
    expect(planItems(many.join('\n'))).toHaveLength(MAX_PLAN_ITEMS);
    const [long] = planItems(`- ${'a'.repeat(3000)}`);
    expect(long).toHaveLength(500);
  });

  it('reads a huge list without hanging', () => {
    const line = `- ${'*'.repeat(1000)} [](`.repeat(20);
    expect(() => planItems(Array(5000).fill(line).join('\n'))).not.toThrow();
  });
});

describe('runPlan', () => {
  it('reads the agent’s latest message with a list', () => {
    const events = [
      user('Plan it'),
      said('- Old step'),
      said('1. One\n2. Two'),
      result('Done planning.'),
    ];
    expect(runPlan(events)).toEqual(['One', 'Two']);
  });

  it('reads the plan Claude Code hands over in plan mode', () => {
    const events = [
      user('Plan it'),
      tool('ExitPlanMode', JSON.stringify({ plan: '## Plan\n- A\n- B' })),
    ];
    expect(runPlan(events)).toEqual(['A', 'B']);
    expect(runPlan([tool('ExitPlanMode', '{"plan": "- cut sh')])).toEqual([]);
  });

  it('looks no further back than the user’s last message', () => {
    expect(
      runPlan([said('- A'), user('Thanks'), said('Glad to help.')]),
    ).toEqual([]);
    expect(runPlan([result('- An error', true)])).toEqual([]);
    expect(runPlan([])).toEqual([]);
  });
});
