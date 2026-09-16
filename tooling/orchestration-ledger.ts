import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, parse } from 'node:path';
import {
  claimIssue,
  newProtocol,
  reconcileTask,
  type Protocol,
} from './orchestration.ts';

type Document = Record<string, unknown>;

function object(value: unknown): value is Document {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function array(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

type Rule = (value: unknown) => boolean;
const text: Rule = (value) => typeof value === 'string' && value.length > 0;
const integer: Rule = (value) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const positive: Rule = (value) => integer(value) && value !== 0;
const commit: Rule = (value) =>
  typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const list =
  (rule: Rule): Rule =>
  (value) =>
    array(value) && value.every(rule);
const choice =
  (...values: unknown[]): Rule =>
  (value) =>
    values.includes(value);
const shape =
  (required: Record<string, Rule>, optional: Record<string, Rule> = {}): Rule =>
  (value) =>
    object(value) &&
    Object.entries(required).every(([key, rule]) => rule(value[key])) &&
    Object.entries(optional).every(
      ([key, rule]) => value[key] === undefined || rule(value[key]),
    );
const candidateShape = shape({
  issue: positive,
  pr: positive,
  baseSha: commit,
  headSha: commit,
  protectedPaths: list(text),
});
const agentShape = shape(
  {
    id: text,
    taskId: text,
    model: choice('gpt-6-astra'),
    effort: choice('low', 'medium', 'high', 'xhigh'),
    role: choice('work', 'review', 'control-review'),
  },
  { baseSha: commit, headSha: commit, reviewRound: integer },
);
const reviewShape = shape({
  agentId: text,
  baseSha: commit,
  headSha: commit,
  verdict: choice('pass', 'changes-requested', 'incomplete'),
  reportPath: text,
  checks: list(text),
  limitations: list(text),
  blockingFindings: list(text),
  round: integer,
});
const mergeShape = shape(
  { token: text, candidate: candidateShape },
  { mergeSha: commit },
);
const acceptanceShape: Rule = (value) =>
  shape({ status: choice('pending') })(value) ||
  shape({ status: choice('passed'), mergeSha: commit, evidencePath: text })(
    value,
  ) ||
  shape({
    status: choice('failed'),
    mergeSha: commit,
    evidencePath: text,
    reason: text,
  })(value);
const checkShape = shape({
  id: integer,
  name: text,
  headSha: text,
  status: text,
  conclusion: (value) => value === null || typeof value === 'string',
  appId: integer,
  workflowPath: text,
  runId: integer,
  baseSha: text,
  event: text,
});
const claimShape = shape(
  {
    issue: positive,
    token: text,
    stage: choice(
      'dispatch-pending',
      'active',
      'merging',
      'post-merge',
      'complete',
      'archived',
    ),
    agents: list(agentShape),
    reviews: list(reviewShape),
    retries: integer,
    repairs: integer,
    reviewRound: integer,
  },
  {
    clientTaskId: text,
    taskId: text,
    candidate: candidateShape,
    attention: text,
    merge: mergeShape,
    mergeHistory: list(mergeShape),
    postMergeChecks: list(
      shape({
        mergeSha: commit,
        checks: list(checkShape),
        outcome: choice('failed', 'success'),
      }),
    ),
    postMergeAcceptance: list(
      shape({ mergeSha: commit, observation: acceptanceShape }),
    ),
    recovery: shape(
      {
        failedMergeSha: commit,
        failedHeadSha: commit,
        failedPr: positive,
        manualPause: choice(true, false),
      },
      { repairBaseSha: commit, diagnosticPath: text },
    ),
    controlDecision: shape({
      candidate: candidateShape,
      priorPolicy: text,
      receiptPath: text,
      coordinatorTaskId: text,
    }),
  },
);
const protocolShape = shape({
  version: choice(2),
  paused: (value) => value === null || text(value),
  maxActiveIssues: positive,
  maxTransientRetries: integer,
  maxRepairs: integer,
  allowedIssues: list(positive),
  claims: list(claimShape),
});

/** Decode durable state on restart; structural validity is not authentication. */
export function parseProtocol(value: unknown): Protocol {
  if (!protocolShape(value))
    throw new Error(
      'Malformed or unknown orchestration protocol; preserve it and stop',
    );
  const protocol = value as Protocol;
  const issues = protocol.claims.map((claim) => claim.issue);
  const tokens = protocol.claims.map((claim) => claim.token);
  const agents = protocol.claims.flatMap((claim) =>
    claim.agents.map((agent) => agent.id),
  );
  if (
    new Set(issues).size !== issues.length ||
    new Set(tokens).size !== tokens.length ||
    new Set(agents).size !== agents.length ||
    issues.some((issue) => !protocol.allowedIssues.includes(issue)) ||
    protocol.claims.filter((claim) => claim.recovery).length > 1
  )
    throw new Error('Inconsistent durable claims; reconcile without dispatch');
  return structuredClone(protocol);
}

function externalFile(file: string): void {
  if (!isAbsolute(file)) throw new Error('Ledger path must be absolute');
  for (let parent = realpathSync(dirname(file)); ; parent = dirname(parent)) {
    if (existsSync(join(parent, '.git')))
      throw new Error('Operational state must stay outside Git worktrees');
    if (parent === parse(parent).root) break;
  }
  if (existsSync(file) && lstatSync(file).isSymbolicLink())
    throw new Error('Ledger cannot be a symbolic link');
}

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function readLedger(file: string): {
  document: Document;
  digest: string;
} {
  externalFile(file);
  const text = readFileSync(file, 'utf8');
  const document: unknown = JSON.parse(text);
  if (!object(document) || document['schemaVersion'] !== 1)
    throw new Error('Unknown ledger schema; preserve it and stop');
  if (document['orchestration'] !== undefined)
    parseProtocol(document['orchestration']);
  return { document, digest: digest(text) };
}

/**
 * Additive adoption of existing issueTasks; never rewrite history or retry an
 * uncertain create. Existing complete/archived legacy evidence stays untouched.
 */
export function importPendingClaims(document: Document): Protocol {
  if (document['orchestration'] !== undefined)
    throw new Error('Protocol already present; reconcile it, do not reimport');
  const allowed = document['allowedIssueNumbers'];
  const tasks = document['issueTasks'];
  if (
    !Array.isArray(allowed) ||
    !allowed.every((issue): issue is number => typeof issue === 'number') ||
    !Array.isArray(tasks)
  )
    throw new Error('Missing enrollment or existing task inventory');
  const configuredLimit = document['maxActiveImplementationTasks'];
  const limit = typeof configuredLimit === 'number' ? configuredLimit : 3;
  // Preserve every existing claim even if capacity was lowered after dispatch.
  let state = newProtocol(allowed, Math.max(limit, tasks.length, 1));
  for (const task of tasks) {
    if (
      !object(task) ||
      typeof task['issue'] !== 'number' ||
      typeof task['dispatchToken'] !== 'string'
    )
      throw new Error('Malformed legacy claim');
    if (state.claims.some((claim) => claim.issue === task['issue']))
      throw new Error('Duplicate legacy issue claim requires reconciliation');
    state = claimIssue(state, task['issue'], task['dispatchToken']);
    const client = task['clientThreadId'];
    const canonical = task['threadId'];
    if (client !== undefined && typeof client !== 'string')
      throw new Error('Invalid pending identity');
    if (canonical !== undefined && typeof canonical !== 'string')
      throw new Error('Invalid canonical identity');
    state = reconcileTask(
      state,
      task['issue'],
      task['dispatchToken'],
      client,
      canonical ? [canonical] : [],
    );
    // Legacy completion cannot be inferred from a word without importing receipts.
    if (task['status'] === 'complete' || task['status'] === 'archived') {
      const claim = state.claims.find((item) => item.issue === task['issue']);
      if (claim)
        claim.attention =
          'Reconcile existing completion receipts; do not redispatch';
    }
  }
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error('Invalid coordinator concurrency');
  state.maxActiveIssues = limit;
  if (
    document['dispatchEnabled'] === false ||
    document['mergeEnabled'] === false
  )
    state.paused = 'Preserved legacy dispatch/merge pause';
  return state;
}

/**
 * Cooperative single-writer lock + content CAS + atomic replacement. A crashed
 * lock is never stolen on a timer. Coordinator reconciles live effects before
 * manually releasing its orphaned lock. No credentials or API calls here.
 * Only the versioned namespace changes; every legacy field remains intact.
 */
export function saveProtocol(
  file: string,
  expectedDigest: string,
  protocol: Protocol,
  operation: string,
): string {
  externalFile(file);
  if (!operation) throw new Error('Invalid protocol update');
  parseProtocol(protocol);
  const lock = `${file}.lock`;
  mkdirSync(lock); // EEXIST rejects a competing/uncertain heartbeat.
  const temporary = `${file}.${randomUUID()}.tmp`;
  let descriptor: number | undefined;
  try {
    const before = readLedger(file);
    if (before.digest !== expectedDigest)
      throw new Error('Ledger changed; reread and reconcile');
    const priorJournal = before.document['orchestrationJournal'];
    if (priorJournal !== undefined && !array(priorJournal))
      throw new Error('Malformed journal; preserve it and stop');
    const text = `${JSON.stringify({ ...before.document, orchestration: protocol, orchestrationJournal: [...(priorJournal ?? []), { operation, at: new Date().toISOString(), previousDigest: expectedDigest, previousProtocol: before.document['orchestration'] ?? null }] }, null, 2)}\n`;
    descriptor = openSync(temporary, 'wx', 0o600);
    writeFileSync(descriptor, text);
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    if (readLedger(file).digest !== expectedDigest)
      throw new Error('Uncoordinated ledger writer; reconcile');
    renameSync(temporary, file);
    return digest(text);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (existsSync(temporary)) unlinkSync(temporary);
    rmdirSync(lock);
  }
}
