import { describe, expect, it } from 'vitest';
import { ANTIGRAVITY, fakeAcp } from '../acp-stand-in.ts';
import { checkAcpAgent, type AcpCheck } from './acp-check.ts';
import { ANTIGRAVITY_CLI } from '../../acp/acp-agents.ts';

const where = { env: {}, cwd: '/work', home: '/nowhere' };

function check(
  agent: ReturnType<typeof fakeAcp>,
  more: Partial<AcpCheck> = {},
) {
  return checkAcpAgent({
    agent: ANTIGRAVITY_CLI,
    find: agent.find,
    spawn: agent.spawn,
    ...where,
    ...more,
  });
}

describe('checkAcpAgent', () => {
  it('opens a session the way a run does and reports what the agent said', async () => {
    const agent = fakeAcp(() => {}, ANTIGRAVITY);
    const report = await check(agent);
    expect(report.started).toEqual(['/found/node', 'g.js', 'acp']);
    expect(report.signInProblem).toBeNull();
    expect(report.session).toEqual({
      id: 'session-1',
      agentPlans: false,
      model: null,
    });
    expect(report.notes).toEqual(['Antigravity CLI 1.5.28 started.']);
    expect(report.otherStdout).toEqual([]);
    expect(agent.sent('session/prompt')).toEqual([]);
    const answers = report.messages as { result?: Record<string, unknown> }[];
    expect(answers[1]?.result?.['modes']).toMatchObject({
      availableModes: ['default', 'accept-edits', 'auto', 'plan'].map((id) => ({
        id,
        name: id,
      })),
    });
  });

  it('reports a missing sign-in as a run would', async () => {
    const report = await check(
      fakeAcp(() => {}, { ...ANTIGRAVITY, authRequired: true }),
    );
    expect(report.session).toEqual({
      error: `Antigravity CLI is not signed in: ${ANTIGRAVITY_CLI.signIn}`,
    });
    expect(report.messages[1]).toMatchObject({
      error: { code: -32000, message: 'Authentication required' },
    });
  });

  it('gives up on an agent that never answers', async () => {
    const report = await check(
      fakeAcp(() => {}, { silent: true }),
      {
        timeoutMs: 20,
      },
    );
    expect(report.session).toEqual({
      error: 'it did not open a session in time',
    });
  });

  it('never starts an agent its settings send past the Google account', async () => {
    const agent = fakeAcp(() => {}, ANTIGRAVITY);
    const report = await check(agent, {
      agent: {
        ...ANTIGRAVITY_CLI,
        signInProblem: () => Promise.resolve('Set up for a key.'),
      },
    });
    expect(report.signInProblem).toBe('Set up for a key.');
    expect(report.started).toBeNull();
    expect(agent.started).toEqual([]);
  });

  it('says when the agent is not installed', async () => {
    const report = await check(
      fakeAcp(() => {}),
      {
        find: () => Promise.resolve(undefined),
      },
    );
    expect(report.started).toBeNull();
    expect(report.session).toEqual({ error: ANTIGRAVITY_CLI.notInstalled });
  });
});
