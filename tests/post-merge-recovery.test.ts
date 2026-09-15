import { expect, it } from 'vitest';
import { parseProtocol } from '../tooling/orchestration-ledger.ts';
import {
  archiveIssue,
  beginPostMergeRepair,
  claimIssue,
  completeIssue,
  newProtocol,
  observeMerge,
  pause,
  prepareMerge,
  reconcileTask,
  recordControlDecision,
  recordReview,
  registerAgent,
  requiredChecks,
  setCandidate,
  type Candidate,
  type AcceptanceObservation,
  type Check,
  type Observation,
  type Protocol,
} from '../tooling/orchestration.ts';

const original: Candidate = {
  issue: 99,
  pr: 102,
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
  protectedPaths: ['tooling/orchestration.ts'],
};
const failedMergeSha = 'c'.repeat(40);
const repair: Candidate = {
  ...original,
  pr: 103,
  baseSha: failedMergeSha,
  headSha: 'd'.repeat(40),
};
const repairedMergeSha = 'e'.repeat(40);
const failedAcceptance: AcceptanceObservation = {
  status: 'failed',
  mergeSha: failedMergeSha,
  evidencePath: 'external/failed-smoke.md',
  reason: 'The accepted smoke check cannot reopen the workspace',
};
const token = (issue: number): string => `claim-${String(issue)}`;
const task = (issue: number): string => `task-${String(issue)}`;

function checks(
  headSha: string,
  baseSha: string,
  event: Check['event'],
  conclusion = 'success',
): Check[] {
  return requiredChecks.map((name, index) => ({
    id: index + 1,
    name,
    headSha,
    baseSha,
    event,
    conclusion,
    status: 'completed',
    appId: 15368,
    runId: 42,
    workflowPath: '.github/workflows/quality.yml',
  }));
}

function observation(candidate: Candidate): Observation {
  return {
    candidate,
    observedAt: 1000,
    mainSha: candidate.baseSha,
    dependenciesFulfilled: true,
    checks: checks(candidate.headSha, candidate.baseSha, 'pull_request'),
    acceptedPolicy: 'accepted-policy',
    acceptanceEvidence: ['acceptance.md'],
    activeAgentIds: [],
    pendingFollowUp: false,
  };
}

function reviewCandidate(
  state: Protocol,
  candidate: Candidate,
  round: string,
): Protocol {
  const { issue } = candidate;
  state = registerAgent(state, issue, token(issue), {
    id: `${round}-worker`,
    taskId: task(issue),
    model: 'gpt-6-astra',
    effort: 'high',
    role: 'work',
  });
  state = setCandidate(state, issue, token(issue), candidate);
  for (const role of ['review', 'control-review'] as const) {
    const id = `${round}-${role}`;
    state = registerAgent(state, issue, token(issue), {
      id,
      taskId: task(issue),
      model: 'gpt-6-astra',
      effort: 'xhigh',
      role,
    });
    state = recordReview(state, issue, token(issue), {
      agentId: id,
      baseSha: candidate.baseSha,
      headSha: candidate.headSha,
      verdict: 'pass',
      reportPath: `${round}-${role}.md`,
      checks: ['acceptance', 'quality'],
      limitations: [],
      blockingFindings: [],
      round:
        state.claims.find((claim) => claim.issue === issue)?.reviewRound ?? -1,
    });
  }
  return recordControlDecision(
    state,
    issue,
    token(issue),
    {
      candidate,
      priorPolicy: 'accepted-policy',
      receiptPath: `${round}-decision.json`,
      coordinatorTaskId: 'coordinator',
    },
    'coordinator',
  );
}

function initialMerged(): Protocol {
  let state = newProtocol([99, 3]);
  for (const issue of [99, 3])
    state = reconcileTask(
      claimIssue(state, issue, token(issue)),
      issue,
      token(issue),
      undefined,
      [task(issue)],
    );
  state = reviewCandidate(state, original, 'original');
  state = prepareMerge(
    state,
    99,
    token(99),
    'original-merge',
    observation(original),
    1001,
  );
  state = observeMerge(state, 99, token(99), {
    state: 'merged',
    baseSha: original.baseSha,
    headSha: original.headSha,
    mergeSha: failedMergeSha,
  });
  return state;
}

function failed(): Protocol {
  return completeIssue(
    initialMerged(),
    99,
    token(99),
    checks(failedMergeSha, original.baseSha, 'push', 'failure'),
    {
      status: 'passed',
      mergeSha: failedMergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
}

function startRecovery(state = failed()): Protocol {
  return beginPostMergeRepair(
    state,
    99,
    token(99),
    failedMergeSha,
    'external/post-merge-failure-diagnostics.md',
    [],
    false,
  );
}

function mergeRepair(state: Protocol): Protocol {
  state = prepareMerge(
    state,
    99,
    token(99),
    'repair-merge',
    observation(repair),
    1001,
  );
  return observeMerge(state, 99, token(99), {
    state: 'merged',
    baseSha: repair.baseSha,
    headSha: repair.headSha,
    mergeSha: repairedMergeSha,
  });
}

it('repairs a persistent failed push in the same task with fresh reviews, exact CI and retained receipts', () => {
  const broken = failed();
  const originalFailedChecks = broken.claims[0]?.postMergeChecks;
  let state = startRecovery(broken);
  expect(state.claims[0]?.taskId).toBe(task(99));
  expect(state.claims[0]?.mergeHistory?.[0]?.mergeSha).toBe(failedMergeSha);
  expect(state.claims[0]?.candidate).toBeUndefined();
  expect(state.claims[0]?.controlDecision).toBeUndefined();
  expect(state.paused).toContain('Post-merge');
  state = parseProtocol(JSON.parse(JSON.stringify(state)) as unknown); // Restart before repair work.
  state = reviewCandidate(state, repair, 'repair');
  state = mergeRepair(state);
  state = completeIssue(
    state,
    99,
    token(99),
    checks(repairedMergeSha, repair.baseSha, 'push'),
    {
      status: 'passed',
      mergeSha: repairedMergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(state.claims[0]?.stage).toBe('complete');
  expect(state.claims[0]?.recovery).toBeUndefined();
  expect(state.paused).toBeNull();
  expect(state.claims[0]?.postMergeChecks?.[0]).toEqual(
    originalFailedChecks?.[0],
  );
  expect(
    state.claims[0]?.postMergeChecks?.map((entry) => [
      entry.mergeSha,
      entry.outcome,
    ]),
  ).toEqual([
    [failedMergeSha, 'failed'],
    [repairedMergeSha, 'success'],
  ]);
  expect(state.claims[0]?.reviews).toHaveLength(4);
  expect(parseProtocol(JSON.parse(JSON.stringify(state)) as unknown)).toEqual(
    state,
  );
  expect(
    archiveIssue(state, 99, token(99), true, [], false).claims[0]?.stage,
  ).toBe('archived');
});

it('keeps unrelated fully reviewed integration and dispatch paused throughout repair', () => {
  let state = startRecovery();
  const other: Candidate = {
    ...repair,
    issue: 3,
    pr: 104,
    headSha: 'f'.repeat(40),
  };
  state = reviewCandidate(state, other, 'other');
  state = reviewCandidate(state, repair, 'repair');
  expect(() =>
    prepareMerge(state, 3, token(3), 'other-merge', observation(other), 1001),
  ).toThrow('Paused');
  const attemptedResume = pause(state, null);
  expect(attemptedResume.paused).toContain('Post-merge');
  expect(() => claimIssue(attemptedResume, 3, token(3))).toThrow('paused');
  expect(() =>
    archiveIssue(attemptedResume, 99, token(99), true, [], false),
  ).toThrow('completion');
});

it('does not let the recovery lane bypass a manual pause, stale evidence or failed required checks', () => {
  const ready = reviewCandidate(startRecovery(), repair, 'repair');
  expect(() =>
    prepareMerge(
      ready,
      99,
      token(99),
      'original-merge',
      observation(repair),
      1001,
    ),
  ).toThrow('token already used');
  const held = pause(ready, 'User requests a stop');
  expect(() =>
    prepareMerge(
      held,
      99,
      token(99),
      'repair-merge',
      observation(repair),
      1001,
    ),
  ).toThrow('Paused');
  const resumed = pause(held, null);
  expect(resumed.paused).toContain('Post-merge');
  expect(() =>
    prepareMerge(
      resumed,
      99,
      token(99),
      'repair-merge',
      observation(original),
      1001,
    ),
  ).toThrow('Stale');
  expect(() =>
    prepareMerge(
      resumed,
      99,
      token(99),
      'repair-merge',
      {
        ...observation(repair),
        checks: checks(
          repair.headSha,
          repair.baseSha,
          'pull_request',
          'failure',
        ),
      },
      1001,
    ),
  ).toThrow('Required check');
  expect(() =>
    prepareMerge(
      resumed,
      99,
      token(99),
      'repair-merge',
      observation(repair),
      400_000,
    ),
  ).toThrow('Stale');
});

it('preserves a later manual pause even after verified repair succeeds', () => {
  const merged = pause(
    mergeRepair(reviewCandidate(startRecovery(), repair, 'repair')),
    'User pause during verification',
  );
  const complete = completeIssue(
    merged,
    99,
    token(99),
    checks(repairedMergeSha, repair.baseSha, 'push'),
    {
      status: 'passed',
      mergeSha: repairedMergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(complete.claims[0]?.stage).toBe('complete');
  expect(complete.claims[0]?.recovery).toBeUndefined();
  expect(complete.paused).toBe('User pause during verification');
  expect(pause(complete, null).paused).toBeNull();
});

it('requires a real failed incident, unchanged observed main, diagnostics and a new repair PR/head', () => {
  expect(() =>
    beginPostMergeRepair(
      newProtocol([99]),
      99,
      token(99),
      failedMergeSha,
      'diagnostics.md',
      [],
      false,
    ),
  ).toThrow();
  expect(() =>
    beginPostMergeRepair(
      failed(),
      99,
      token(99),
      original.baseSha,
      'diagnostics.md',
      [],
      false,
    ),
  ).toThrow('changed main');
  expect(() =>
    beginPostMergeRepair(
      failed(),
      99,
      token(99),
      failedMergeSha,
      '',
      [],
      false,
    ),
  ).toThrow('diagnostics');
  expect(() =>
    beginPostMergeRepair(
      failed(),
      99,
      token(99),
      failedMergeSha,
      'diagnostics.md',
      ['live-agent'],
      false,
    ),
  ).toThrow('subagents');
  const state = startRecovery();
  for (const candidate of [
    original,
    { ...repair, pr: original.pr },
    { ...repair, headSha: failedMergeSha },
    { ...repair, baseSha: original.baseSha },
  ])
    expect(() => setCandidate(state, 99, token(99), candidate)).toThrow(
      'Recovery',
    );
  expect(() =>
    prepareMerge(
      setCandidate(state, 99, token(99), repair),
      99,
      token(99),
      'repair-merge',
      observation(repair),
      1001,
    ),
  ).toThrow('review');
  expect(() =>
    recordReview(setCandidate(state, 99, token(99), repair), 99, token(99), {
      agentId: 'original-review',
      baseSha: repair.baseSha,
      headSha: repair.headSha,
      verdict: 'pass',
      reportPath: 'reused.md',
      checks: ['quality'],
      limitations: [],
      blockingFindings: [],
      round:
        setCandidate(state, 99, token(99), repair).claims[0]?.reviewRound ?? -1,
    }),
  ).toThrow('registered');
});

it('retains another failed repair and enforces bounded further repairs without accepting the original SHA', () => {
  let state = mergeRepair(reviewCandidate(startRecovery(), repair, 'repair'));
  state = completeIssue(
    state,
    99,
    token(99),
    checks(repairedMergeSha, repair.baseSha, 'push', 'failure'),
    {
      status: 'passed',
      mergeSha: repairedMergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(
    state.claims[0]?.postMergeChecks?.map((entry) => entry.outcome),
  ).toEqual(['failed', 'failed']);
  expect(state.claims[0]?.recovery?.failedMergeSha).toBe(repairedMergeSha);
  expect(() => archiveIssue(state, 99, token(99), true, [], false)).toThrow(
    'completion',
  );
  const stale = completeIssue(
    state,
    99,
    token(99),
    checks(failedMergeSha, original.baseSha, 'push'),
    {
      status: 'passed',
      mergeSha: repairedMergeSha,
      evidencePath: 'post-merge-acceptance.md',
    },
    [],
    false,
  );
  expect(stale.claims[0]?.stage).toBe('post-merge');
  expect(stale.claims[0]?.postMergeChecks?.at(-1)?.outcome).toBe('failed');
  expect(() =>
    beginPostMergeRepair(
      { ...state, maxRepairs: 1 },
      99,
      token(99),
      repairedMergeSha,
      'repair-failure.md',
      [],
      false,
    ),
  ).toThrow('budget');
  const next = beginPostMergeRepair(
    state,
    99,
    token(99),
    repairedMergeSha,
    'repair-failure.md',
    [],
    false,
  );
  expect(
    next.claims[0]?.mergeHistory?.map((receipt) => receipt.mergeSha),
  ).toEqual([failedMergeSha, repairedMergeSha]);
});

it('recovers failed acceptance with green CI through a new reviewed repair while preserving both observations', () => {
  const greenChecks = checks(failedMergeSha, original.baseSha, 'push');
  let state = completeIssue(
    initialMerged(),
    99,
    token(99),
    greenChecks,
    failedAcceptance,
    [],
    false,
  );
  expect(state.claims[0]?.postMergeChecks?.[0]).toMatchObject({
    outcome: 'success',
    checks: greenChecks,
  });
  expect(state.claims[0]?.postMergeAcceptance?.[0]?.observation).toEqual(
    failedAcceptance,
  );
  expect(state.claims[0]?.attention).toContain('cannot reopen');
  expect(state.claims[0]?.recovery?.failedMergeSha).toBe(failedMergeSha);
  state = parseProtocol(JSON.parse(JSON.stringify(state)) as unknown);
  state = reviewCandidate(startRecovery(state), repair, 'acceptance-repair');
  expect(() =>
    prepareMerge(
      pause(state, 'Manual inspection hold'),
      99,
      token(99),
      'held-repair',
      observation(repair),
      1001,
    ),
  ).toThrow('Paused');
  state = mergeRepair(state);
  state = completeIssue(
    state,
    99,
    token(99),
    checks(repairedMergeSha, repair.baseSha, 'push'),
    {
      status: 'passed',
      mergeSha: repairedMergeSha,
      evidencePath: 'external/repaired-smoke.md',
    },
    [],
    false,
  );
  expect(state.claims[0]?.taskId).toBe(task(99));
  expect(state.claims[0]?.stage).toBe('complete');
  expect(state.claims[0]?.mergeHistory?.[0]?.mergeSha).toBe(failedMergeSha);
  expect(
    state.claims[0]?.postMergeChecks?.map((receipt) => receipt.outcome),
  ).toEqual(['success', 'success']);
  expect(
    state.claims[0]?.postMergeAcceptance?.map(
      (receipt) => receipt.observation.status,
    ),
  ).toEqual(['failed', 'passed']);
  expect(state.claims[0]?.postMergeAcceptance?.[0]?.observation).toEqual(
    failedAcceptance,
  );
  expect(state.paused).toBeNull();
  expect(parseProtocol(JSON.parse(JSON.stringify(state)) as unknown)).toEqual(
    state,
  );
});

it('keeps pending acceptance and active follow-up incomplete without fabricating an incident', () => {
  const merged = initialMerged();
  const greenChecks = checks(failedMergeSha, original.baseSha, 'push');
  const pending = completeIssue(
    merged,
    99,
    token(99),
    greenChecks,
    { status: 'pending' },
    [],
    false,
  );
  expect(pending.claims[0]?.stage).toBe('post-merge');
  expect(pending.claims[0]?.recovery).toBeUndefined();
  expect(pending.claims[0]?.postMergeChecks?.[0]?.outcome).toBe('success');
  expect(pending.claims[0]?.postMergeAcceptance?.[0]?.observation.status).toBe(
    'pending',
  );
  expect(() => startRecovery(pending)).toThrow('No failed');
  expect(() => archiveIssue(pending, 99, token(99), true, [], false)).toThrow(
    'completion',
  );
  for (const outstanding of [
    { agents: ['finishing-agent'], followUp: false },
    { agents: [], followUp: true },
  ]) {
    const waiting = completeIssue(
      merged,
      99,
      token(99),
      greenChecks,
      {
        status: 'passed',
        mergeSha: failedMergeSha,
        evidencePath: 'acceptance.md',
      },
      outstanding.agents,
      outstanding.followUp,
    );
    expect(waiting.claims[0]?.stage).toBe('post-merge');
    expect(waiting.claims[0]?.recovery).toBeUndefined();
    expect(() => startRecovery(waiting)).toThrow('No failed');
  }
});

it('rejects stale, absent or empty acceptance evidence instead of inventing a result', () => {
  const merged = initialMerged();
  const greenChecks = checks(failedMergeSha, original.baseSha, 'push');
  expect(() =>
    completeIssue(
      merged,
      99,
      token(99),
      greenChecks,
      {
        status: 'failed',
        mergeSha: original.headSha,
        evidencePath: 'old-smoke.md',
        reason: 'Old failure',
      },
      [],
      false,
    ),
  ).toThrow('stale');
  expect(() =>
    completeIssue(
      merged,
      99,
      token(99),
      greenChecks,
      {
        status: 'failed',
        mergeSha: failedMergeSha,
        evidencePath: '',
        reason: 'Failure',
      },
      [],
      false,
    ),
  ).toThrow('evidence');
  expect(() =>
    completeIssue(
      merged,
      99,
      token(99),
      greenChecks,
      {
        status: 'failed',
        mergeSha: failedMergeSha,
        evidencePath: 'smoke.md',
        reason: ' ',
      },
      [],
      false,
    ),
  ).toThrow('reason');
  expect(() =>
    completeIssue(
      merged,
      99,
      token(99),
      greenChecks,
      { status: 'passed', mergeSha: failedMergeSha, evidencePath: '' },
      [],
      false,
    ),
  ).toThrow('evidence');
  expect(merged.claims[0]?.postMergeAcceptance).toBeUndefined();
});

it('records another green-CI acceptance failure and permits only another reviewed repair', () => {
  let state = completeIssue(
    initialMerged(),
    99,
    token(99),
    checks(failedMergeSha, original.baseSha, 'push'),
    failedAcceptance,
    [],
    false,
  );
  state = mergeRepair(
    reviewCandidate(startRecovery(state), repair, 'acceptance-repair1'),
  );
  state = completeIssue(
    state,
    99,
    token(99),
    checks(repairedMergeSha, repair.baseSha, 'push'),
    {
      status: 'failed',
      mergeSha: repairedMergeSha,
      evidencePath: 'external/second-smoke-failure.md',
      reason: 'Recovery still cannot reopen the workspace',
    },
    [],
    false,
  );
  expect(
    state.claims[0]?.postMergeChecks?.map((receipt) => receipt.outcome),
  ).toEqual(['success', 'success']);
  expect(
    state.claims[0]?.postMergeAcceptance?.map(
      (receipt) => receipt.observation.status,
    ),
  ).toEqual(['failed', 'failed']);
  expect(() => archiveIssue(state, 99, token(99), true, [], false)).toThrow(
    'completion',
  );
  expect(() =>
    completeIssue(
      state,
      99,
      token(99),
      checks(repairedMergeSha, repair.baseSha, 'push'),
      {
        status: 'passed',
        mergeSha: failedMergeSha,
        evidencePath: 'old-success.md',
      },
      [],
      false,
    ),
  ).toThrow('stale');
  state = beginPostMergeRepair(
    state,
    99,
    token(99),
    repairedMergeSha,
    'external/second-smoke-failure.md',
    [],
    false,
  );
  const repair2 = {
    ...repair,
    pr: 104,
    baseSha: repairedMergeSha,
    headSha: 'f'.repeat(40),
  };
  const finalMergeSha = '1'.repeat(40);
  state = reviewCandidate(state, repair2, 'acceptance-repair2');
  state = prepareMerge(
    state,
    99,
    token(99),
    'second-repair-merge',
    observation(repair2),
    1001,
  );
  state = observeMerge(state, 99, token(99), {
    state: 'merged',
    baseSha: repair2.baseSha,
    headSha: repair2.headSha,
    mergeSha: finalMergeSha,
  });
  state = completeIssue(
    state,
    99,
    token(99),
    checks(finalMergeSha, repair2.baseSha, 'push'),
    {
      status: 'passed',
      mergeSha: finalMergeSha,
      evidencePath: 'external/final-smoke-pass.md',
    },
    [],
    false,
  );
  expect(state.claims[0]?.stage).toBe('complete');
  expect(
    state.claims[0]?.postMergeAcceptance?.map(
      (receipt) => receipt.observation.status,
    ),
  ).toEqual(['failed', 'failed', 'passed']);
  expect(
    state.claims[0]?.mergeHistory?.map((receipt) => receipt.mergeSha),
  ).toEqual([failedMergeSha, repairedMergeSha]);
});
