import { expect, it } from 'vitest';
import { parseProtocol } from '../tooling/orchestration-ledger.ts';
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
  type Agent,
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

function review(agentId: string, round = 2): Review {
  return {
    agentId,
    baseSha,
    headSha,
    verdict: 'pass',
    reportPath: 'external-evidence/review.md',
    checks: ['quality', 'issue acceptance'],
    limitations: [],
    blockingFindings: [],
    round,
  };
}

function reviewed(): Protocol {
  let state = frozen();
  for (const role of ['review'] as const) {
    state = registerAgent(state, 99, 'claim99', {
      id: role,
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort: 'high',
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

it.each(['low', 'medium'] as const)(
  'registers %s contributors and independent reviewers for the exact candidate',
  (effort) => {
    const worker: Agent = {
      id: 'new-worker',
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort,
      role: 'work',
    };
    const contributed = registerAgent(active(), 99, 'claim99', worker);
    const state = registerAgent(
      setCandidate(contributed, 99, 'claim99', candidate),
      99,
      'claim99',
      { ...worker, id: 'new-reviewer', role: 'review' },
    );
    expect(state.claims[0]?.agents).toEqual([
      worker,
      {
        ...worker,
        id: 'new-reviewer',
        role: 'review',
        baseSha,
        headSha,
        reviewRound: state.claims[0]?.reviewRound,
      },
    ]);
    expect(() =>
      registerAgent(state, 99, 'claim99', { ...worker, role: 'review' }),
    ).toThrow('independent');
  },
);

it.each([
  { model: 'other-model', effort: 'medium' },
  { model: 'gpt-6-astra', effort: 'max' },
  { model: 'gpt-6-astra', effort: '' },
  { model: 'gpt-6-astra', effort: null },
])('rejects invalid registration settings %j without mutation', (settings) => {
  const state = active();
  const before = structuredClone(state);
  const untrusted = {
    id: 'invalid-worker',
    taskId: 'issue-task99',
    role: 'work',
    ...settings,
  };
  expect(() => registerAgent(state, 99, 'claim99', untrusted as Agent)).toThrow(
    'Unsupported agent configuration',
  );
  expect(state).toEqual(before);
});

it('admits a protected candidate with one complete independent review and coordinator decision', () => {
  expect(ready().claims[0]?.reviews).toHaveLength(1);
  expect(merging().claims[0]?.stage).toBe('merging');
});

it('reuses the independent reviewer after repair while retaining verdicts across restart', () => {
  const prior = recordReview(reviewed(), 99, 'claim99', {
    ...review('review'),
    verdict: 'changes-requested',
    blockingFindings: ['Acceptance fails'],
  });
  const updated = { ...candidate, headSha: 'd'.repeat(40) };
  let state = setCandidate(prior, 99, 'claim99', updated);
  state = registerAgent(state, 99, 'claim99', {
    id: 'review',
    taskId: 'issue-task99',
    model: 'gpt-6-astra',
    effort: 'high',
    role: 'review',
  });
  expect(() => recordReview(state, 99, 'claim99', review('review'))).toThrow(
    'Stale',
  );
  expect(() =>
    recordReview(state, 99, 'claim99', {
      ...review('review'),
      headSha: updated.headSha,
      round: 0,
    }),
  ).toThrow('Stale');
  state = recordReview(state, 99, 'claim99', {
    ...review('review'),
    headSha: updated.headSha,
    round: state.claims[0]?.reviewRound ?? -1,
  });
  expect(state.claims[0]?.reviews.slice(0, 2)).toEqual(
    prior.claims[0]?.reviews,
  );
  expect(state.claims[0]?.agents).toHaveLength(2);
  state = parseProtocol(JSON.parse(JSON.stringify(state)) as unknown);
  state = recordControlDecision(
    state,
    99,
    'claim99',
    {
      candidate: updated,
      priorPolicy: 'accepted-policy-reference',
      receiptPath: 'external-evidence/recheck-adoption.json',
      coordinatorTaskId: 'coordinator',
    },
    'coordinator',
  );
  expect(
    prepareMerge(
      state,
      99,
      'claim99',
      'repair-merge',
      {
        ...observation(),
        candidate: updated,
        checks: checks(updated.headSha),
      },
      1001,
    ).claims[0]?.stage,
  ).toBe('merging');
});

it.each([
  'changes-requested',
  'incomplete',
  'blocking-finding',
  'wrong-head',
  'wrong-base',
  'wrong-round',
])(
  'rejects a latest %s result instead of falling back to an earlier pass',
  (scenario) => {
    const state = ready();
    const claim = state.claims[0];
    if (!claim) throw new Error('Missing claim');
    const latest = { ...review('review'), round: claim.reviewRound };
    if (scenario === 'changes-requested' || scenario === 'incomplete')
      latest.verdict = scenario;
    if (scenario === 'blocking-finding')
      latest.blockingFindings = ['Acceptance fails'];
    if (scenario === 'wrong-head') latest.headSha = baseSha;
    if (scenario === 'wrong-base') latest.baseSha = headSha;
    if (scenario === 'wrong-round') latest.round--;
    // Also validate persisted observations at merge time, not only on insertion.
    claim.reviews.push(latest);
    expect(() =>
      prepareMerge(state, 99, 'claim99', 'merge99', observation(), 1001),
    ).toThrow('review');
  },
);

it('requires a renewed control decision after a same-revision reviewer correction', () => {
  let state = recordReview(ready(), 99, 'claim99', {
    ...review('review'),
    verdict: 'incomplete',
  });
  expect(state.claims[0]?.controlDecision).toBeUndefined();
  state = recordReview(state, 99, 'claim99', review('review'));
  expect(() =>
    prepareMerge(state, 99, 'claim99', 'merge99', observation(), 1001),
  ).toThrow('control decision');
  expect(state.claims[0]?.reviews.map((item) => item.verdict)).toEqual([
    'pass',
    'incomplete',
    'pass',
  ]);
});

it('rejects omitted or stale rounds when the same reviewer rechecks unchanged SHAs', () => {
  const prior = ready();
  const corrected = {
    ...candidate,
    protectedPaths: [...candidate.protectedPaths, 'AGENTS.md'],
  };
  let state = setCandidate(prior, 99, 'claim99', corrected);
  state = registerAgent(state, 99, 'claim99', {
    id: 'review',
    taskId: 'issue-task99',
    model: 'gpt-6-astra',
    effort: 'high',
    role: 'review',
  });
  const unstamped = review('review');
  delete unstamped.round;
  expect(() => recordReview(state, 99, 'claim99', unstamped)).toThrow(
    'Stale review',
  );
  expect(() => recordReview(state, 99, 'claim99', review('review'))).toThrow(
    'Stale review',
  );
  const decision = {
    candidate: corrected,
    priorPolicy: 'accepted-policy-reference',
    receiptPath: 'external-evidence/recheck.md',
    coordinatorTaskId: 'coordinator',
  };
  expect(() =>
    recordControlDecision(state, 99, 'claim99', decision, 'coordinator'),
  ).toThrow('review');
  expect(state.claims[0]?.reviews).toEqual(prior.claims[0]?.reviews);
  const claim = state.claims[0];
  if (!claim) throw new Error('Missing claim');
  state = recordReview(state, 99, 'claim99', {
    ...review('review', claim.reviewRound),
    reportPath: 'external-evidence/recheck.md',
  });
  state = recordControlDecision(state, 99, 'claim99', decision, 'coordinator');
  expect(
    prepareMerge(
      state,
      99,
      'claim99',
      'corrected-merge',
      {
        ...observation(),
        candidate: corrected,
      },
      1001,
    ).claims[0]?.stage,
  ).toBe('merging');
  expect(parseProtocol(JSON.parse(JSON.stringify(state)) as unknown)).toEqual(
    state,
  );
});

it.each(['complete', 'archived'] as const)(
  'reads historical two-review %s records unchanged',
  (stage) => {
    let state = registerAgent(reviewed(), 99, 'claim99', {
      id: 'historic-control-review',
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort: 'xhigh',
      role: 'control-review',
    });
    state = recordReview(
      state,
      99,
      'claim99',
      review('historic-control-review'),
    );
    const claim = state.claims[0];
    if (!claim) throw new Error('Missing claim');
    claim.stage = stage;
    expect(parseProtocol(JSON.parse(JSON.stringify(state)) as unknown)).toEqual(
      state,
    );
  },
);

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

it('requires a same-task independent reviewer distinct from every contributor', () => {
  expect(() =>
    registerAgent(frozen(), 99, 'claim99', {
      id: 'worker1',
      taskId: 'issue-task99',
      model: 'gpt-6-astra',
      effort: 'xhigh',
      role: 'review',
    }),
  ).toThrow('independent');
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
    expect(state.claims[0]?.reviews).toHaveLength(1); // Retained history, invalid for the new round.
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
  expect(repaired.claims[0]?.reviews).toHaveLength(1);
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
