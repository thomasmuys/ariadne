import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  importPendingClaims,
  parseProtocol,
  readLedger,
  saveProtocol,
} from '../tooling/orchestration-ledger.ts';
import {
  claimIssue,
  newProtocol,
  reconcileTask,
  registerAgent,
} from '../tooling/orchestration.ts';

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function fixture(): string {
  const directory = mkdtempSync(join(tmpdir(), 'ariadne-ledger-test-'));
  temporaryDirectories.push(directory);
  const file = join(directory, 'state.json');
  writeFileSync(
    file,
    JSON.stringify({
      schemaVersion: 1,
      allowedIssueNumbers: [99, 3],
      maxActiveImplementationTasks: 3,
      issueTasks: [
        {
          issue: 99,
          dispatchToken: 'existing99',
          clientThreadId: 'client-existing',
          status: 'setup-pending',
        },
      ],
      implementation: { issue: 94, status: 'complete' },
      reviewTasks: [
        { verdict: 'pass', durableReportPath: 'retained-evidence.md' },
      ],
      mainConsolidation: { archiveHashesVerified: true },
      unknownFutureField: { preserve: true },
    }),
  );
  return file;
}

it('imports existing uncertain dispatch once and preserves all legacy evidence on atomic update', () => {
  const file = fixture();
  const before = readLedger(file);
  const protocol = importPendingClaims(before.document);
  expect(protocol.claims[0]?.clientTaskId).toBe('client-existing');
  expect(protocol.claims[0]?.stage).toBe('dispatch-pending');
  expect(() => claimIssue(protocol, 99, 'new-dispatch')).toThrow(
    'already claimed',
  );
  const resultDigest = saveProtocol(
    file,
    before.digest,
    protocol,
    'Adopt existing issue claims',
  );
  const after = readLedger(file);
  expect(after.digest).toBe(resultDigest);
  for (const [key, value] of Object.entries(before.document))
    expect(after.document[key]).toEqual(value);
  expect(() => importPendingClaims(after.document)).toThrow('already present');
});

it('rejects duplicate heartbeat updates and preserves the winning receipt', () => {
  const file = fixture();
  const first = readLedger(file);
  const second = readLedger(file);
  saveProtocol(
    file,
    first.digest,
    importPendingClaims(first.document),
    'First heartbeat',
  );
  const winning = readFileSync(file, 'utf8');
  expect(() =>
    saveProtocol(file, second.digest, newProtocol([99]), 'Stale heartbeat'),
  ).toThrow('changed');
  expect(readFileSync(file, 'utf8')).toBe(winning);
});

it.each(['low', 'medium', 'high', 'xhigh'] as const)(
  'round-trips %s agent settings through the external ledger without rewriting history',
  (effort) => {
    const file = fixture();
    const before = readLedger(file);
    const state = registerAgent(
      reconcileTask(
        importPendingClaims(before.document),
        99,
        'existing99',
        'client-existing',
        ['task99'],
      ),
      99,
      'existing99',
      {
        id: 'worker99',
        taskId: 'task99',
        model: 'gpt-6-astra',
        effort,
        role: 'work',
      },
    );
    saveProtocol(file, before.digest, state, 'Record observed agent settings');
    const after = readLedger(file);
    expect(parseProtocol(after.document['orchestration'])).toEqual(state);
    for (const [key, value] of Object.entries(before.document))
      expect(after.document[key]).toEqual(value);
  },
);

it.each([
  { model: 'other-model', effort: 'low' },
  { model: 'gpt-6-astra', effort: 'max' },
  { model: 'gpt-6-astra', effort: '' },
  { model: 'gpt-6-astra', effort: null },
])(
  'rejects invalid persisted settings %j without changing the ledger',
  (settings) => {
    const file = fixture();
    const before = readLedger(file);
    const state = importPendingClaims(before.document);
    const claim = state.claims[0];
    if (!claim) throw new Error('Missing claim');
    writeFileSync(
      file,
      JSON.stringify({
        ...before.document,
        orchestration: {
          ...state,
          claims: [
            {
              ...claim,
              agents: [
                { id: 'worker99', taskId: 'task99', role: 'work', ...settings },
              ],
            },
          ],
        },
      }),
    );
    const corrupted = readFileSync(file, 'utf8');
    expect(() => readLedger(file)).toThrow('Malformed');
    expect(readFileSync(file, 'utf8')).toBe(corrupted);
  },
);

it('does not steal a crashed coordinator lock or discard an uncertain external action', () => {
  const file = fixture();
  const before = readLedger(file);
  mkdirSync(`${file}.lock`);
  expect(() =>
    saveProtocol(file, before.digest, newProtocol([99]), 'Competing heartbeat'),
  ).toThrow();
  expect(readLedger(file).digest).toBe(before.digest);
});

it('rejects unknown schema and malformed history without replacing the file', () => {
  const file = fixture();
  writeFileSync(file, '{"schemaVersion":999,"retained":true}');
  expect(() => readLedger(file)).toThrow('Unknown ledger schema');
  writeFileSync(file, '{"schemaVersion":1,"orchestrationJournal":false}');
  const before = readLedger(file);
  expect(() =>
    saveProtocol(file, before.digest, newProtocol([99]), 'Bad journal'),
  ).toThrow('Malformed journal');
  expect(readLedger(file).digest).toBe(before.digest);
});

it('rejects tracked-worktree destinations and duplicate legacy claims', () => {
  const file = fixture();
  const before = readLedger(file);
  const tasks: unknown = before.document['issueTasks'];
  expect(Array.isArray(tasks)).toBe(true);
  expect(() =>
    importPendingClaims({
      ...before.document,
      issueTasks: Array.isArray(tasks)
        ? [...(tasks as unknown[]), ...(tasks as unknown[])]
        : [],
    }),
  ).toThrow('Duplicate');
  mkdirSync(join(file, '..', '.git'));
  expect(() => readLedger(file)).toThrow('outside Git');
});

it('retains lowered concurrency and pause instead of discarding existing work', () => {
  const before = readLedger(fixture());
  const protocol = importPendingClaims({
    ...before.document,
    maxActiveImplementationTasks: 1,
    dispatchEnabled: false,
  });
  expect(protocol.maxActiveIssues).toBe(1);
  expect(protocol.paused).toContain('Preserved');
  expect(protocol.claims).toHaveLength(1);
});

it('decodes a restart snapshot and fails closed on corrupted protocol limits or schema', () => {
  const original = newProtocol([99]);
  expect(
    parseProtocol(JSON.parse(JSON.stringify(original)) as unknown),
  ).toEqual(original);
  expect(() => parseProtocol({ ...original, version: 99 })).toThrow('unknown');
  expect(() =>
    parseProtocol({ ...original, maxTransientRetries: null }),
  ).toThrow('Malformed');
  const file = fixture();
  const before = readLedger(file);
  writeFileSync(
    file,
    JSON.stringify({
      ...before.document,
      orchestration: { ...original, claims: null },
    }),
  );
  expect(() => readLedger(file)).toThrow('Malformed');
});
