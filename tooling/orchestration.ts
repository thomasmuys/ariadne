/**
 * Bookkeeping for the existing Codex coordinator, not a scheduler or authority.
 * Callers must obtain observations directly from GitHub/Codex and use accepted
 * helper code. A candidate-authored object is never an authenticated receipt.
 */
export interface Candidate {
  issue: number;
  pr: number;
  baseSha: string;
  headSha: string;
  protectedPaths: string[];
}

export interface Agent {
  id: string;
  taskId: string;
  model: 'gpt-6-astra';
  /** Recorded settings include historical agents, not just future dispatch defaults. */
  effort: 'low' | 'medium' | 'high' | 'xhigh';
  role: 'work' | 'review' | 'control-review';
  baseSha?: string;
  headSha?: string;
  reviewRound?: number;
}

export interface Review {
  agentId: string;
  baseSha: string;
  headSha: string;
  verdict: 'pass' | 'changes-requested' | 'incomplete';
  reportPath: string;
  checks: string[];
  limitations: string[];
  blockingFindings: string[];
  /** Required on new observations; optional only for legacy in-memory records. */
  round?: number;
}

export interface Check {
  id: number;
  name: string;
  headSha: string;
  status: string;
  conclusion: string | null;
  appId: number;
  workflowPath: string;
  runId: number;
  baseSha: string;
  event: 'pull_request' | 'push';
}

export interface Observation {
  candidate: Candidate;
  observedAt: number;
  mainSha: string;
  dependenciesFulfilled: boolean;
  checks: Check[];
  /** An independently adopted policy reference, never read from the PR. */
  acceptedPolicy: string;
  acceptanceEvidence: string[];
  activeAgentIds: string[];
  pendingFollowUp: boolean;
}

export type AcceptanceObservation =
  | { status: 'pending' }
  | { status: 'passed'; mergeSha: string; evidencePath: string }
  | {
      status: 'failed';
      mergeSha: string;
      evidencePath: string;
      reason: string;
    };

export interface Claim {
  issue: number;
  token: string;
  clientTaskId?: string;
  taskId?: string;
  stage:
    | 'dispatch-pending'
    | 'active'
    | 'merging'
    | 'post-merge'
    | 'complete'
    | 'archived';
  agents: Agent[];
  reviews: Review[];
  candidate?: Candidate;
  retries: number;
  repairs: number;
  reviewRound: number;
  attention?: string;
  merge?: { token: string; candidate: Candidate; mergeSha?: string };
  mergeHistory?: NonNullable<Claim['merge']>[];
  postMergeChecks?: {
    mergeSha: string;
    checks: Check[];
    outcome: 'failed' | 'success';
  }[];
  postMergeAcceptance?: {
    mergeSha: string;
    observation: AcceptanceObservation;
  }[];
  recovery?: {
    failedMergeSha: string;
    failedHeadSha: string;
    failedPr: number;
    manualPause: boolean;
    repairBaseSha?: string;
    diagnosticPath?: string;
  };
  controlDecision?: {
    candidate: Candidate;
    priorPolicy: string;
    receiptPath: string;
    coordinatorTaskId: string;
  };
}

export interface Protocol {
  version: 2;
  paused: string | null;
  maxActiveIssues: number;
  maxTransientRetries: number;
  maxRepairs: number;
  allowedIssues: number[];
  claims: Claim[];
}

export const requiredChecks = [
  'Quality (ubuntu-latest)',
  'Quality (windows-latest)',
  'Accepted control policy',
  'ariadne/ci',
];

const postMergePause = 'Post-merge verification failed or incomplete';

function requireCondition(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}

function sha(value: string): void {
  requireCondition(/^[a-f0-9]{40}$/.test(value), 'Expected full commit SHA');
}

function sameCandidate(left: Candidate, right: Candidate): boolean {
  return (
    left.issue === right.issue &&
    left.pr === right.pr &&
    left.baseSha === right.baseSha &&
    left.headSha === right.headSha &&
    [...left.protectedPaths].sort().join('\0') ===
      [...right.protectedPaths].sort().join('\0')
  );
}

export function newProtocol(
  allowedIssues: number[],
  maxActiveIssues = 3,
): Protocol {
  requireCondition(
    Number.isSafeInteger(maxActiveIssues) && maxActiveIssues > 0,
    'Invalid concurrency',
  );
  requireCondition(
    allowedIssues.every((issue) => Number.isSafeInteger(issue) && issue > 0) &&
      new Set(allowedIssues).size === allowedIssues.length,
    'Invalid enrollment',
  );
  return {
    version: 2,
    paused: null,
    maxActiveIssues,
    maxTransientRetries: 2,
    maxRepairs: 3,
    allowedIssues: [...allowedIssues],
    claims: [],
  };
}

function claimFor(state: Protocol, issue: number, token: string): Claim {
  const claim = state.claims.find((item) => item.issue === issue);
  requireCondition(
    claim && claim.token === token,
    'Unknown or stale issue claim',
  );
  return claim;
}

function mutate(state: Protocol, update: (next: Protocol) => void): Protocol {
  const next = structuredClone(state);
  update(next);
  return next;
}

/** Persist this intent before calling create_thread. Never expire a pending claim. */
export function claimIssue(
  state: Protocol,
  issue: number,
  token: string,
): Protocol {
  return mutate(state, (next) => {
    requireCondition(
      !next.paused && !next.claims.some((claim) => claim.recovery),
      'Coordinator paused',
    );
    requireCondition(
      Number.isSafeInteger(issue) && issue > 0 && token.length > 0,
      'Invalid claim',
    );
    requireCondition(
      next.allowedIssues.includes(issue),
      'Issue is not enrolled',
    );
    const existing = next.claims.find((item) => item.issue === issue);
    if (existing) {
      requireCondition(existing.token === token, 'Issue already claimed');
      return; // Replayed heartbeat must reuse the existing intent and task.
    }
    requireCondition(
      !next.claims.some((item) => item.token === token),
      'Duplicate dispatch token',
    );
    requireCondition(
      next.claims.filter(
        (item) => !['complete', 'archived'].includes(item.stage),
      ).length < next.maxActiveIssues,
      'Issue capacity reached',
    );
    next.claims.push({
      issue,
      token,
      stage: 'dispatch-pending',
      agents: [],
      reviews: [],
      retries: 0,
      repairs: 0,
      reviewRound: 0,
    });
  });
}

/** Empty/ambiguous inventory means wait, not permission to create another task. */
export function reconcileTask(
  state: Protocol,
  issue: number,
  token: string,
  clientTaskId: string | undefined,
  canonicalMatches: string[],
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      canonicalMatches.every(
        (id) => id.length > 0 && !id.startsWith('client-'),
      ),
      'Client identity is not canonical',
    );
    requireCondition(
      new Set(canonicalMatches).size === canonicalMatches.length,
      'Duplicate task observation',
    );
    if (clientTaskId) {
      requireCondition(
        !claim.clientTaskId || claim.clientTaskId === clientTaskId,
        'Pending identity changed',
      );
      claim.clientTaskId = clientTaskId;
    }
    if (canonicalMatches.length > 1) {
      claim.attention = 'Ambiguous task creation; reconcile without redispatch';
      return;
    }
    const taskId = canonicalMatches[0];
    if (!taskId) return;
    requireCondition(
      !claim.taskId || claim.taskId === taskId,
      'Canonical task identity changed',
    );
    requireCondition(
      !next.claims.some(
        (other) => other.issue !== issue && other.taskId === taskId,
      ),
      'Task already belongs to another issue',
    );
    claim.taskId = taskId;
    if (claim.stage === 'dispatch-pending') claim.stage = 'active';
    if (claim.attention?.startsWith('Ambiguous task creation'))
      delete claim.attention;
  });
}

/** Register every contributor, including research, design, tests and repairs. */
export function registerAgent(
  state: Protocol,
  issue: number,
  token: string,
  agent: Agent,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'active' && claim.taskId === agent.taskId,
      'Agent must belong to the active issue task',
    );
    requireCondition(
      ['gpt-6-astra'].includes(agent.model) &&
        ['low', 'medium', 'high', 'xhigh'].includes(agent.effort) &&
        agent.id.length > 0,
      'Unsupported agent configuration',
    );
    requireCondition(
      ['work', 'review', 'control-review'].includes(agent.role),
      'Invalid agent role',
    );
    const owner = next.claims.find((item) =>
      item.agents.some((registered) => registered.id === agent.id),
    );
    const registered = owner?.agents.find((item) => item.id === agent.id);
    requireCondition(
      !registered ||
        (owner === claim &&
          registered.role !== 'work' &&
          agent.role === registered.role),
      'Reviewer must be independent and belong to this issue task',
    );
    if (agent.role !== 'work') {
      requireCondition(
        claim.candidate,
        'Freeze candidate before review registration',
      );
      agent = {
        ...agent,
        baseSha: claim.candidate.baseSha,
        headSha: claim.candidate.headSha,
        reviewRound: claim.reviewRound,
      };
    }
    if (agent.role === 'work') {
      claim.reviewRound++;
      delete claim.controlDecision;
    }
    if (registered) Object.assign(registered, agent);
    else claim.agents.push(agent);
  });
}

export function setCandidate(
  state: Protocol,
  issue: number,
  token: string,
  candidate: Candidate,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'active' &&
        candidate.issue === issue &&
        Number.isSafeInteger(candidate.pr) &&
        candidate.pr > 0,
      'Invalid candidate',
    );
    sha(candidate.baseSha);
    sha(candidate.headSha);
    if (claim.recovery) {
      requireCondition(
        candidate.baseSha === claim.recovery.repairBaseSha &&
          candidate.pr !== claim.recovery.failedPr &&
          candidate.headSha !== claim.recovery.failedHeadSha &&
          candidate.headSha !== claim.recovery.failedMergeSha,
        'Recovery requires a new repair PR and head on the observed main',
      );
    }
    requireCondition(
      new Set(candidate.protectedPaths).size ===
        candidate.protectedPaths.length &&
        candidate.protectedPaths.every((path) => path.length > 0),
      'Invalid protected paths',
    );
    if (!claim.candidate || !sameCandidate(claim.candidate, candidate)) {
      claim.reviewRound++;
      delete claim.controlDecision;
    }
    claim.candidate = structuredClone(candidate);
  });
}

/** Caller records the actual registered subagent result, never an author JSON file. */
export function recordReview(
  state: Protocol,
  issue: number,
  token: string,
  review: Review,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    const agent = claim.agents.find((item) => item.id === review.agentId);
    requireCondition(
      claim.stage === 'active' &&
        agent &&
        agent.role !== 'work' &&
        claim.candidate,
      'Unregistered independent reviewer',
    );
    requireCondition(
      review.baseSha === claim.candidate.baseSha &&
        review.headSha === claim.candidate.headSha &&
        review.round === claim.reviewRound,
      'Stale review',
    );
    requireCondition(
      agent.baseSha === review.baseSha && agent.headSha === review.headSha,
      'Reviewer was not registered for this candidate',
    );
    requireCondition(
      agent.reviewRound === claim.reviewRound,
      'Reviewer belongs to a previous review round',
    );
    requireCondition(
      ['pass', 'changes-requested', 'incomplete'].includes(review.verdict) &&
        review.reportPath.length > 0 &&
        review.checks.length > 0,
      'Incomplete review evidence',
    );
    // Append rechecks; never rewrite earlier verdicts or promote a stale pass.
    delete claim.controlDecision;
    claim.reviews.push({
      ...structuredClone(review),
      round: claim.reviewRound,
    });
  });
}

export function validateChecks(
  checks: Check[],
  expectedSha: string,
  expectedBase: string,
  event: Check['event'],
): void {
  sha(expectedSha);
  sha(expectedBase);
  let runId: number | undefined;
  for (const name of requiredChecks) {
    const matches = checks.filter((check) => check.name === name);
    requireCondition(
      matches.length === 1,
      `Missing or ambiguous required check: ${name}`,
    );
    const check = matches[0];
    requireCondition(
      check &&
        Number.isSafeInteger(check.id) &&
        check.id > 0 &&
        check.headSha === expectedSha &&
        check.status === 'completed' &&
        check.conclusion === 'success' &&
        check.appId === 15368 &&
        Number.isSafeInteger(check.runId) &&
        check.runId > 0 &&
        check.baseSha === expectedBase &&
        check.event === event &&
        check.workflowPath === '.github/workflows/quality.yml',
      `Required check did not succeed for current candidate: ${name}`,
    );
    requireCondition(
      runId === undefined || runId === check.runId,
      'Required checks belong to different workflow runs',
    );
    runId = check.runId;
  }
}

function validateReviews(claim: Claim): void {
  requireCondition(claim.candidate, 'Missing candidate');
  const latestReviews = new Map<string, Review>();
  for (const review of claim.reviews) latestReviews.set(review.agentId, review);
  const currentReviews = [...latestReviews.values()].filter(
    (review) => review.round === claim.reviewRound,
  );
  const pass = currentReviews.find(
    (review) =>
      claim.agents.some(
        (agent) =>
          agent.id === review.agentId &&
          agent.role === 'review' &&
          agent.reviewRound === claim.reviewRound &&
          agent.baseSha === review.baseSha &&
          agent.headSha === review.headSha,
      ) &&
      review.baseSha === claim.candidate?.baseSha &&
      review.headSha === claim.candidate.headSha &&
      review.verdict === 'pass' &&
      review.blockingFindings.length === 0,
  );
  requireCondition(pass, 'Missing independent review pass');
  requireCondition(
    !currentReviews.some(
      (review) =>
        review.baseSha !== claim.candidate?.baseSha ||
        review.headSha !== claim.candidate.headSha ||
        review.verdict !== 'pass' ||
        review.blockingFindings.length > 0,
    ),
    'Unresolved review finding or incomplete review',
  );
}

/** Only the coordinator may call this after observing the complete PR review.
 * This records its decision; neither the function nor its JSON authenticates it.
 * For #99 the receipt must explicitly adopt the change in CI semantics before
 * a fresh reporting run can count. Previous failed checks remain failures.
 */
export function recordControlDecision(
  state: Protocol,
  issue: number,
  token: string,
  decision: NonNullable<Claim['controlDecision']>,
  expectedCoordinatorTaskId: string,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'active' &&
        claim.candidate &&
        claim.candidate.protectedPaths.length > 0 &&
        sameCandidate(claim.candidate, decision.candidate),
      'Control decision is stale',
    );
    requireCondition(
      decision.coordinatorTaskId === expectedCoordinatorTaskId &&
        expectedCoordinatorTaskId.length > 0 &&
        decision.priorPolicy.length > 0 &&
        decision.receiptPath.length > 0,
      'Missing coordinator adoption receipt',
    );
    validateReviews(claim);
    claim.controlDecision = structuredClone(decision);
  });
}

/** Save before the coordinator calls merge with expected head; this calls no API. */
export function prepareMerge(
  state: Protocol,
  issue: number,
  token: string,
  mergeToken: string,
  observation: Observation,
  now: number,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    const recoveryOwner = next.claims.find((item) => item.recovery);
    const repairing =
      recoveryOwner === claim &&
      claim.recovery?.repairBaseSha !== undefined &&
      !claim.recovery.manualPause;
    requireCondition(
      !claim.attention &&
        ((!next.paused && !recoveryOwner) ||
          (repairing && next.paused === postMergePause)),
      'Paused or needs attention',
    );
    requireCondition(
      !next.claims.some(
        (item) => item.stage === 'merging' || item.stage === 'post-merge',
      ),
      'Another merge requires reconciliation',
    );
    requireCondition(
      claim.stage === 'active' &&
        claim.candidate &&
        sameCandidate(claim.candidate, observation.candidate),
      'Stale candidate observation',
    );
    requireCondition(
      observation.mainSha === claim.candidate.baseSha &&
        observation.dependenciesFulfilled &&
        (!claim.recovery ||
          claim.candidate.baseSha === claim.recovery.repairBaseSha),
      'Main or dependencies changed',
    );
    requireCondition(
      Number.isFinite(now) &&
        observation.observedAt <= now &&
        now - observation.observedAt <= 300_000,
      'Stale live observation',
    );
    requireCondition(
      observation.acceptedPolicy.length > 0 && mergeToken.length > 0,
      'Missing accepted policy or merge intent',
    );
    requireCondition(
      observation.acceptanceEvidence.length > 0 &&
        observation.activeAgentIds.length === 0 &&
        !observation.pendingFollowUp,
      'Acceptance or subagent work is incomplete',
    );
    requireCondition(
      !next.claims.some(
        (item) =>
          item.merge?.token === mergeToken ||
          item.mergeHistory?.some((receipt) => receipt.token === mergeToken),
      ),
      'Merge intent token already used',
    );
    validateChecks(
      observation.checks,
      claim.candidate.headSha,
      claim.candidate.baseSha,
      'pull_request',
    );
    validateReviews(claim);
    if (claim.candidate.protectedPaths.length) {
      requireCondition(
        claim.controlDecision &&
          sameCandidate(claim.controlDecision.candidate, claim.candidate) &&
          claim.controlDecision.priorPolicy === observation.acceptedPolicy,
        'Missing current coordinator control decision',
      );
    }
    claim.merge = {
      token: mergeToken,
      candidate: structuredClone(claim.candidate),
    };
    claim.stage = 'merging';
  });
}

/** An uncertain response retains intent and prevents a second merge. */
export function observeMerge(
  state: Protocol,
  issue: number,
  token: string,
  result:
    | { state: 'unknown' }
    | { state: 'open'; baseSha: string; headSha: string }
    | { state: 'merged'; baseSha: string; headSha: string; mergeSha: string },
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.merge && ['merging', 'post-merge'].includes(claim.stage),
      'No merge intent',
    );
    if (result.state === 'unknown') return;
    requireCondition(
      result.baseSha === claim.merge.candidate.baseSha &&
        result.headSha === claim.merge.candidate.headSha,
      'Unexpected merged candidate',
    );
    if (result.state === 'open') {
      requireCondition(
        claim.stage === 'merging' && !claim.merge.mergeSha,
        'Already observed a completed merge',
      );
      claim.retries++;
      if (claim.retries > next.maxTransientRetries)
        claim.attention = 'Merge retry budget exhausted';
      claim.stage = 'active'; // Fresh gate evidence is required for another call.
      return;
    }
    sha(result.mergeSha);
    requireCondition(
      !claim.merge.mergeSha || claim.merge.mergeSha === result.mergeSha,
      'Merge receipt changed',
    );
    claim.merge.mergeSha = result.mergeSha;
    claim.stage = 'post-merge';
  });
}

export function completeIssue(
  state: Protocol,
  issue: number,
  token: string,
  checks: Check[],
  acceptance: AcceptanceObservation,
  activeAgents: string[],
  pendingFollowUp: boolean,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'post-merge' && claim.merge?.mergeSha,
      'No accepted merge receipt',
    );
    requireCondition(
      ['pending', 'passed', 'failed'].includes(acceptance.status),
      'Invalid acceptance observation',
    );
    if (acceptance.status !== 'pending') {
      requireCondition(
        acceptance.mergeSha === claim.merge.mergeSha,
        'Acceptance observation is stale for this merge',
      );
      requireCondition(
        acceptance.evidencePath.trim().length > 0,
        'Acceptance requires concrete evidence',
      );
    }
    if (acceptance.status === 'failed')
      requireCondition(
        acceptance.reason.trim().length > 0,
        'Failed acceptance requires a concrete reason',
      );
    let checkFailure: string | undefined;
    try {
      validateChecks(
        checks,
        claim.merge.mergeSha,
        claim.merge.candidate.baseSha,
        'push',
      );
    } catch (error) {
      checkFailure =
        error instanceof Error ? error.message : 'Post-merge check failure';
    }
    claim.postMergeChecks = [
      ...(claim.postMergeChecks ?? []),
      {
        mergeSha: claim.merge.mergeSha,
        checks: structuredClone(checks),
        outcome: checkFailure ? 'failed' : 'success',
      },
    ];
    claim.postMergeAcceptance = [
      ...(claim.postMergeAcceptance ?? []),
      {
        mergeSha: claim.merge.mergeSha,
        observation: structuredClone(acceptance),
      },
    ];
    const acceptanceFailure =
      acceptance.status === 'failed' ? acceptance.reason : undefined;
    if (checkFailure || acceptanceFailure) {
      const manualPause = claim.recovery?.manualPause ?? next.paused !== null;
      claim.recovery = {
        failedMergeSha: claim.merge.mergeSha,
        failedHeadSha: claim.merge.candidate.headSha,
        failedPr: claim.merge.candidate.pr,
        manualPause,
      };
      if (!manualPause) next.paused = postMergePause;
      claim.attention = [checkFailure, acceptanceFailure]
        .filter((reason) => reason !== undefined)
        .join('; ');
      return;
    }
    // Pending observation or outstanding work is not a failed acceptance result.
    if (
      acceptance.status === 'pending' ||
      activeAgents.length > 0 ||
      pendingFollowUp
    )
      return;
    claim.stage = 'complete';
    if (
      claim.recovery &&
      !claim.recovery.manualPause &&
      next.paused === postMergePause
    )
      next.paused = null;
    delete claim.recovery;
    delete claim.attention;
  });
}

/** Open only this incident's same-task repair lane; unrelated work stays paused. */
export function beginPostMergeRepair(
  state: Protocol,
  issue: number,
  token: string,
  observedMainSha: string,
  diagnosticPath: string,
  activeAgents: string[],
  pendingFollowUp: boolean,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'post-merge' &&
        claim.merge?.mergeSha &&
        claim.recovery &&
        claim.attention,
      'No failed post-merge incident to repair',
    );
    requireCondition(
      observedMainSha === claim.merge.mergeSha &&
        observedMainSha === claim.recovery.failedMergeSha,
      'Reconcile changed main before starting recovery',
    );
    requireCondition(
      diagnosticPath.length > 0 &&
        activeAgents.length === 0 &&
        !pendingFollowUp,
      'Preserve diagnostics and reconcile subagents before recovery',
    );
    requireCondition(
      claim.repairs < next.maxRepairs,
      'Repair budget exhausted',
    );
    claim.mergeHistory = [
      ...(claim.mergeHistory ?? []),
      structuredClone(claim.merge),
    ];
    claim.recovery.repairBaseSha = observedMainSha;
    claim.recovery.diagnosticPath = diagnosticPath;
    claim.repairs++;
    claim.reviewRound++;
    claim.stage = 'active';
    delete claim.merge;
    delete claim.candidate;
    delete claim.controlDecision;
    delete claim.attention;
  });
}

export function archiveIssue(
  state: Protocol,
  issue: number,
  token: string,
  evidencePreserved: boolean,
  activeAgents: string[],
  pendingFollowUp: boolean,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'complete' &&
        evidencePreserved &&
        activeAgents.length === 0 &&
        !pendingFollowUp,
      'Archive requires verified completion and durable evidence',
    );
    claim.stage = 'archived';
  });
}

export function pause(state: Protocol, reason: string | null): Protocol {
  return mutate(state, (next) => {
    requireCondition(
      reason === null || reason.length > 0,
      'Pause requires a reason',
    );
    const incident = next.claims.find((claim) => claim.recovery)?.recovery;
    if (incident) incident.manualPause = reason !== null;
    // Removing a manual hold never removes the independent recovery pause.
    next.paused = reason ?? (incident ? postMergePause : null);
  });
}

export function resolveInterruption(
  state: Protocol,
  issue: number,
  token: string,
  resolution: string,
  activeAgents: string[],
  pendingFollowUp: boolean,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'active' &&
        claim.attention &&
        resolution.length > 0 &&
        activeAgents.length === 0 &&
        !pendingFollowUp,
      'Reconcile interrupted work before resuming',
    );
    requireCondition(
      claim.retries <= next.maxTransientRetries &&
        claim.repairs <= next.maxRepairs,
      'Exhausted budget requires an explicit coordinator limit change',
    );
    delete claim.attention;
    claim.reviewRound++;
    delete claim.controlDecision;
  });
}

export function recordInterruption(
  state: Protocol,
  issue: number,
  token: string,
  kind: 'transient' | 'repair' | 'interrupted',
  reason: string,
): Protocol {
  return mutate(state, (next) => {
    const claim = claimFor(next, issue, token);
    requireCondition(
      claim.stage === 'active' || claim.stage === 'dispatch-pending',
      'Reconcile integration before retry',
    );
    if (kind === 'transient') claim.retries++;
    if (kind === 'repair') {
      claim.repairs++;
      claim.reviewRound++;
      delete claim.controlDecision;
    }
    if (
      kind === 'interrupted' ||
      claim.retries > next.maxTransientRetries ||
      claim.repairs > next.maxRepairs
    )
      claim.attention = reason;
  });
}
