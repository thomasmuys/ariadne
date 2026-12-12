import type { AgentRun } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { gitLine, prettyInput, runBadge, toolSummary } from './run-text.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';

function makeRun(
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
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status,
    sessionId: null,
    error: null,
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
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

describe('runBadge', () => {
  it('shows where a stopped queued run’s work stands', () => {
    const run: AgentRun = {
      ...makeRun('2026-12-09T10:00:00.000Z'),
      branch: 'ariadne/x',
      review: 'pending',
    };
    expect(runBadge({ ...run, status: 'done' }).text).toBe('To review');
    expect(runBadge({ ...run, status: 'running' }).text).toBe('Working');
    expect(runBadge({ ...run, status: 'queued', review: null }).text).toBe(
      'Queued',
    );
    // Sent back to its cloud session, with earlier work still to review.
    expect(runBadge({ ...run, status: 'cloud', where: 'cloud' }).text).toBe(
      'Working in the cloud',
    );
  });
});

describe('gitLine', () => {
  it('names the Git author and GitHub account the run works as', () => {
    expect(
      gitLine({
        git: { author: 'Ada <ada@work.example>', github: 'ada-work' },
      }),
    ).toBe('Commits as Ada <ada@work.example> · GitHub ada-work');
    expect(gitLine({ git: { author: null, github: 'ada-work' } })).toBe(
      'GitHub ada-work',
    );
    expect(gitLine({ git: null })).toBeUndefined();
  });
});
