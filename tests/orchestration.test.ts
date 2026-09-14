import { expect, it } from 'vitest';
import {
  archiveIssue,
  claimIssue,
  completeIssue,
  newProtocol,
  observeMerge,
  pause,
  prepareMerge,
  reconcileTask,
  recordControlDecision,
  recordInterruption,
  recordReview,
  registerAgent,
  requiredChecks,
  resolveInterruption,
  setCandidate,
  type Candidate,
  type Check,
  type Observation,
  type Protocol,
  type Review,
} from '../tooling/orchestration.ts';

const baseSha = 'a'.repeat(40);
const headSha = 'b'.repeat(40);
const mergeSha = 'c'.repeat(40);
const candidate: Candidate = {
  issue: 99,
  pr: 100,
  baseSha,
  headSha,
  protectedPaths: ['tooling/orchestration.ts'],
};
const checks = (sha = headSha): Check[] =>
  requiredChecks.map((name, index) => ({
    id: index + 1,
    name,
    headSha: sha,
    status: 'completed',
    conclusion: 'success',
    appId: 15368,
    workflowPath: '.github/workflows/quality.yml',
    runId: 42,
    baseSha,
    event: sha === mergeSha ? 'push' : 'pull_request',
  }));
const observation = (): Observation => ({
  candidate,
  observedAt: 1000,
  mainSha: baseSha,
  dependenciesFulfilled: true,
  checks: checks(),
  acceptedPolicy: 'accepted-policy-reference',
  acceptanceEvidence: ['acceptance report'],
  activeAgentIds: [],
  pendingFollowUp: false,
});

function active(): Protocol {
  return reconcileTask(
    claimIssue(newProtocol([99, 3]), 99, 'claim99'),
    99,
    'claim99',
    'client-pending99',
    ['issue-task99'],
  );
}

function frozen(): Protocol {
  return setCandidate(
    registerAgent(active(), 99, 'claim99', {
      id: 'worker1',
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort: 'high',
      role: 'work',
    }),
    99,
    'claim99',
    candidate,
  );
}

function review(agentId: string): Review {
  return {
    agentId,
    baseSha,
    headSha,
    verdict: 'pass',
    reportPath: 'external-evidence/review.md',
    checks: ['quality', 'issue acceptance'],
    limitations: [],
    blockingFindings: [],
  };
}

function reviewed(): Protocol {
  let state = frozen();
  for (const role of ['review', 'control-review'] as const) {
    state = registerAgent(state, 99, 'claim99', {
      id: role,
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort: 'xhigh',
      role,
    });
    state = recordReview(state, 99, 'claim99', review(role));
  }
  return state;
}

function ready(): Protocol {
  return recordControlDecision(
    reviewed(),
    99,
    'claim99',
    {
      candidate,
      priorPolicy: 'accepted-policy-reference',
      receiptPath: 'external-evidence/adoption.json',
      coordinatorTaskId: 'coordinator',
    },
    'coordinator',
  );
}

function merging(): Protocol {
  return prepareMerge(ready(), 99, 'claim99', 'merge99', observation(), 1001);
}

function merged(): Protocol {
  return observeMerge(merging(), 99, 'claim99', {
    state: 'merged',
    baseSha,
    headSha,
    mergeSha,
  });
}

it('replays a heartbeat claim without creating another task or losing its pending identity', () => {
  const pending = reconcileTask(
    claimIssue(newProtocol([99]), 99, 'claim99'),
    99,
    'claim99',
    'client-pending99',
    [],
  );
  expect(claimIssue(pending, 99, 'claim99')).toEqual(pending);
  expect(() => claimIssue(pending, 99, 'different')).toThrow('already claimed');
  expect(
    reconcileTask(pending, 99, 'claim99', undefined, []).claims[0]?.stage,
  ).toBe('dispatch-pending');
  expect(() =>
    reconcileTask(pending, 99, 'claim99', undefined, ['client-not-canonical']),
  ).toThrow('not canonical');
});

it('stops on ambiguous create receipts and retains the original claim', () => {
  const ambiguous = reconcileTask(active(), 99, 'claim99', undefined, [
    'task-a',
    'task-b',
  ]);
  expect(ambiguous.claims[0]?.attention).toContain('Ambiguous');
  expect(() =>
    reconcileTask(ambiguous, 99, 'claim99', undefined, ['task-a']),
  ).toThrow('identity changed');
  expect(() =>
    reconcileTask(active(), 99, 'stale-token', undefined, []),
  ).toThrow('stale');
});

it('enforces enrollment and adjustable capacity while retaining existing claims', () => {
  const state = claimIssue(newProtocol([99, 3], 1), 99, 'claim99');
  expect(() => claimIssue(state, 3, 'claim3')).toThrow('capacity');
  expect(
    claimIssue({ ...state, maxActiveIssues: 2 }, 3, 'claim3').claims,
  ).toHaveLength(2);
  expect(() => claimIssue(state, 20, 'claim20')).toThrow('not enrolled');
  expect(() => claimIssue(pause(state, 'User pause'), 3, 'claim3')).toThrow(
    'paused',
  );
});

it('requires same-task fresh reviewers distinct from every contributor and each other', () => {
  expect(() =>
    registerAgent(frozen(), 99, 'claim99', {
      id: 'worker1',
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort: 'xhigh',
      role: 'review',
    }),
  ).toThrow('fresh');
  expect(() =>
    registerAgent(frozen(), 99, 'claim99', {
      id: 'other',
      taskId: 'separate-review-task',
      model: 'gpt-6-astra',
      effort: 'xhigh',
      role: 'review',
    }),
  ).toThrow('issue task');
  expect(() =>
    recordReview(frozen(), 99, 'claim99', review('unregistered')),
  ).toThrow('Unregistered');
  expect(() =>
    recordReview(frozen(), 99, 'claim99', review('worker1')),
  ).toThrow('Unregistered');
});

it('invalidates review and control decision when head, base or protected paths change', () => {
  for (const updated of [
    { ...candidate, headSha: 'd'.repeat(40) },
    { ...candidate, baseSha: 'd'.repeat(40) },
    {
      ...candidate,
      protectedPaths: [...candidate.protectedPaths, 'AGENTS.md'],
    },
  ]) {
    const state = setCandidate(ready(), 99, 'claim99', updated);
    expect(state.claims[0]?.reviews).toHaveLength(2); // Retained history, invalid for the new round.
    expect(state.claims[0]?.controlDecision).toBeUndefined();
    expect(() =>
      recordReview(state, 99, 'claim99', {
        ...review('review'),
        baseSha: updated.baseSha,
        headSha: updated.headSha,
      }),
    ).toThrow();
    expect(() =>
      prepareMerge(state, 99, 'claim99', 'merge99', observation(), 1001),
    ).toThrow();
  }
});

it('does not treat detector success as authorization or let a stale adoption authorize controls', () => {
  expect(() =>
    prepareMerge(reviewed(), 99, 'claim99', 'merge99', observation(), 1001),
  ).toThrow('coordinator control decision');
  expect(() =>
    recordControlDecision(
      reviewed(),
      99,
      'claim99',
      {
        candidate: { ...candidate, headSha: 'd'.repeat(40) },
        priorPolicy: 'accepted-policy-reference',
        receiptPath: 'external-evidence/adoption.json',
        coordinatorTaskId: 'coordinator',
      },
      'coordinator',
    ),
  ).toThrow('stale');
  expect(() =>
    recordControlDecision(
      reviewed(),
      99,
      'claim99',
      {
        candidate,
        priorPolicy: 'accepted-policy-reference',
        receiptPath: 'external-evidence/adoption.json',
        coordinatorTaskId: 'author',
      },
      'coordinator',
    ),
  ).toThrow('coordinator');
  expect(() =>
    prepareMerge(
      ready(),
      99,
      'claim99',
      'merge99',
      { ...observation(), acceptedPolicy: 'candidate-policy' },
      1001,
    ),
  ).toThrow('coordinator control decision');
});

it.each(['failure', 'skipped', 'cancelled', 'timed_out', 'neutral', null])(
  'rejects required CI conclusion %s even after independent adoption',
  (conclusion) => {
    const observed = observation();
    const check = observed.checks[2];
    if (check) check.conclusion = conclusion;
    expect(() =>
      prepareMerge(ready(), 99, 'claim99', 'merge99', observed, 1001),
    ).toThrow('Required check');
  },
);

it.each([
  'missing',
  'duplicate',
  'stale-sha',
  'wrong-producer',
  'wrong-workflow',
  'stale-base',
  'mixed-runs',
  'wrong-event',
  'running',
])('rejects %s required CI', (scenario) => {
  const observed = observation();
  const check = observed.checks[0];
  if (!check) throw new Error('Fixture check missing');
  if (scenario === 'missing') observed.checks.shift();
  if (scenario === 'duplicate') observed.checks.push({ ...check, id: 50 });
  if (scenario === 'stale-sha') check.headSha = baseSha;
  if (scenario === 'wrong-producer') check.appId = 999;
  if (scenario === 'wrong-workflow')
    check.workflowPath = '.github/workflows/spoof.yml';
  if (scenario === 'stale-base') check.baseSha = headSha;
  if (scenario === 'mixed-runs') check.runId = 999;
  if (scenario === 'wrong-event') check.event = 'push';
  if (scenario === 'running') check.status = 'in_progress';
  expect(() =>
    prepareMerge(ready(), 99, 'claim99', 'merge99', observed, 1001),
  ).toThrow();
});

it.each([
  'changed-main',
  'dependency',
  'stale-observation',
  'active-agent',
  'pending-work',
  'acceptance',
])('rejects %s at merge time', (scenario) => {
  const observed = observation();
  if (scenario === 'changed-main') observed.mainSha = headSha;
  if (scenario === 'dependency') observed.dependenciesFulfilled = false;
  if (scenario === 'stale-observation') observed.observedAt = -400_000;
  if (scenario === 'active-agent') observed.activeAgentIds = ['worker1'];
  if (scenario === 'pending-work') observed.pendingFollowUp = true;
  if (scenario === 'acceptance') observed.acceptanceEvidence = [];
  expect(() =>
    prepareMerge(ready(), 99, 'claim99', 'merge99', observed, 1001),
  ).toThrow();
});

it('keeps uncertain merge intent across restart and serializes until post-merge success', () => {
  const pending = merging();
  expect(observeMerge(pending, 99, 'claim99', { state: 'unknown' })).toEqual(
    pending,
  );
  expect(() =>
    prepareMerge(pending, 99, 'claim99', 'retry', observation(), 1001),
  ).toThrow('reconciliation');
  expect(() =>
    observeMerge(pending, 99, 'claim99', {
      state: 'merged',
      baseSha,
      headSha: baseSha,
      mergeSha,
    }),
  ).toThrow('Unexpected');
  expect(() =>
    prepareMerge(merged(), 99, 'claim99', 'retry', observation(), 1001),
  ).toThrow('reconciliation');
  const complete = completeIssue(
    merged(),
    99,
    'claim99',
    checks(mergeSha),
    {
      status: 'passed',
      mergeSha: mergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(complete.claims[0]?.stage).toBe('complete');
  expect(
    archiveIssue(complete, 99, 'claim99', true, [], false).claims[0]?.stage,
  ).toBe('archived');
});

it('pauses dispatch and merges on missing or failed post-merge checks', () => {
  const failed = completeIssue(
    merged(),
    99,
    'claim99',
    [],
    {
      status: 'passed',
      mergeSha: mergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(failed.paused).toContain('Post-merge');
  expect(failed.claims[0]?.stage).toBe('post-merge');
  expect(() => claimIssue(failed, 3, 'claim3')).toThrow('paused');
  expect(() => archiveIssue(failed, 99, 'claim99', true, [], false)).toThrow(
    'verified completion',
  );
});

it('never archives idle, interrupted, unmerged or incomplete tasks', () => {
  expect(() =>
    archiveIssue(active(), 99, 'claim99', true, [], false),
  ).toThrow();
  const pending = completeIssue(
    merged(),
    99,
    'claim99',
    checks(mergeSha),
    { status: 'pending' },
    [],
    false,
  );
  expect(pending.claims[0]?.stage).toBe('post-merge');
  expect(pending.claims[0]?.recovery).toBeUndefined();
  const complete = completeIssue(
    merged(),
    99,
    'claim99',
    checks(mergeSha),
    {
      status: 'passed',
      mergeSha: mergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(() =>
    archiveIssue(complete, 99, 'claim99', false, [], false),
  ).toThrow();
  expect(() =>
    archiveIssue(complete, 99, 'claim99', true, ['late-agent'], false),
  ).toThrow();
  expect(() => archiveIssue(complete, 99, 'claim99', true, [], true)).toThrow();
});

it('preserves one task through interruptions and bounded repair attempts', () => {
  let state = recordInterruption(
    ready(),
    99,
    'claim99',
    'interrupted',
    'Reconcile interrupted subagent',
  );
  expect(state.claims[0]?.taskId).toBe('issue-task99');
  expect(() =>
    prepareMerge(state, 99, 'claim99', 'merge99', observation(), 1001),
  ).toThrow('attention');
  state = active();
  for (let attempt = 0; attempt < 3; attempt++)
    state = recordInterruption(
      state,
      99,
      'claim99',
      'transient',
      'Retry budget exhausted',
    );
  expect(state.claims[0]?.attention).toBe('Retry budget exhausted');
  expect(state.claims).toHaveLength(1);
  const repaired = recordInterruption(
    ready(),
    99,
    'claim99',
    'repair',
    'Repair finding',
  );
  expect(repaired.claims[0]?.reviews).toHaveLength(2);
  expect(repaired.claims[0]?.controlDecision).toBeUndefined();
});

it.each(['changes-requested', 'incomplete'] as const)(
  'rejects an explicit %s review verdict',
  (verdict) => {
    const registered = registerAgent(frozen(), 99, 'claim99', {
      id: 'review',
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort: 'xhigh',
      role: 'review',
    });
    const state = recordReview(registered, 99, 'claim99', {
      ...review('review'),
      verdict,
    });
    expect(() =>
      prepareMerge(state, 99, 'claim99', 'merge99', observation(), 1001),
    ).toThrow('review');
  },
);

it('requires fresh gate evidence after an authoritative unmerged observation', () => {
  const recovered = observeMerge(merging(), 99, 'claim99', {
    state: 'open',
    baseSha,
    headSha,
  });
  expect(recovered.claims[0]?.stage).toBe('active');
  expect(() =>
    prepareMerge(recovered, 99, 'claim99', 'merge99', observation(), 1001),
  ).toThrow('token already used');
  expect(() =>
    prepareMerge(
      recovered,
      99,
      'claim99',
      'merge99-retry',
      observation(),
      400_000,
    ),
  ).toThrow('Stale');
  expect(
    prepareMerge(recovered, 99, 'claim99', 'merge99-retry', observation(), 1001)
      .claims[0]?.stage,
  ).toBe('merging');
});

it('resolving an interruption requires no remaining subagent work and fresh review', () => {
  const interrupted = recordInterruption(
    ready(),
    99,
    'claim99',
    'interrupted',
    'Agent stopped',
  );
  expect(
    reconcileTask(interrupted, 99, 'claim99', undefined, ['issue-task99'])
      .claims[0]?.attention,
  ).toBe('Agent stopped');
  expect(() =>
    resolveInterruption(
      interrupted,
      99,
      'claim99',
      'Reconciled',
      ['worker1'],
      false,
    ),
  ).toThrow('Reconcile');
  const resolved = resolveInterruption(
    interrupted,
    99,
    'claim99',
    'Reconciled',
    [],
    false,
  );
  expect(resolved.claims[0]?.attention).toBeUndefined();
  expect(() =>
    prepareMerge(resolved, 99, 'claim99', 'merge99', observation(), 1001),
  ).toThrow('review');
  const failed = completeIssue(
    merged(),
    99,
    'claim99',
    [],
    {
      status: 'passed',
      mergeSha: mergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(pause(failed, null).paused).toContain('Post-merge');
  expect(() => claimIssue(pause(failed, null), 3, 'claim3')).toThrow('paused');
});
