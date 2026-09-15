# SQLite integration fixtures

Issue [#11](https://github.com/thomasmuys/ariadne/issues/11), catalogue **211**. These helpers extend the existing Vitest runner and the accepted [native SQLite proof](../architecture/NATIVE-SQLITE.md). They create no product schema, persistence operation, WAL policy, installer, or supported migration format. Drizzle's inferred schema/query typing remains unadopted; its existing narrow runtime adapter is unchanged.

## Use in an owning feature test

Import `sqliteTest` from `tests/fixtures/sqlite.ts` and request `{ sqlite }` in the test callback. Each requested fixture owns a fresh directory directly under the resolved operating-system temporary directory, an exclusively created `integration.sqlite`, and a separate `resources` directory. No existing database or user directory can be supplied to the factory.

```ts
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';

test('reopens committed state', ({ sqlite }) => {
  const connection = sqlite.open();
  // Wire the owning feature's real persistence adapter/application operation here.
  const reopened = sqlite.restart();
  expect(connection.open).toBe(false);
  expect(reopened.name).toBe(sqlite.databasePath);
});
```

`open({ readonly: true })` opens a tracked read-only connection. Every open requires the existing file, enables foreign keys, and uses a zero busy timeout so a lock conflict is observed immediately. This is a test setting, not the future application's retry policy. `restart()` closes **all** tracked connections and reopens the same existing file. It models connection restart, not process termination or power loss; #9's separate native harness retains its process-restart evidence.

`close()` closes all tracked handles, including when another close fails, and retains failures in an `AggregateError`. A caller may close a handle early. Failed initialization closes the partially initialized handle; if that close also fails, both errors survive and the handle stays tracked for teardown. Callers using another adapter's own connections must close those connections themselves before fixture teardown; the accepted native probe does this in `finally` blocks.

## Transactions, failures and stale writes

`tooling/database-scenarios.ts` supplies three direct helpers:

- `inTransaction(connection, callback)` invokes a real immediate SQLite transaction (or nested savepoint). The callback must be synchronous; returning a promise/thenable throws inside the transaction and rolls back. Do not start asynchronous work inside it: the helper cannot cancel an already scheduled continuation.
- `failureAt(name)` supplies a named `reach(checkpoint)` seam that throws `InjectedFailure` and counts `hits`. Assert the hit count alongside state assertions to prove execution reached the intended mutation. Other errors remain failures.
- `withStaleSnapshot(read, competingCommit, staleAttempt)` explicitly orders a retained revision, a competing commit, and the stale attempt. It introduces no sleeps or fake concurrency; the feature owns revision checking and the test asserts its outcome.

`tests/fixtures/synthetic-revisions.ts` is explicitly synthetic current/history data demonstrating these helpers. It is not a shared domain write implementation. The regression suite checks real SQL rollback after current and history mutations, a real uniqueness error, a stale write through two connections, lock rejection and retry, nested rollback, same-file reopen, and retained resource bytes. An additional test uses #9's real Drizzle migrations to fail and recover the same temporary database while preserving the original-format copy. Future features must add tests through their own application operations, authorization and migration contracts.

## Cleanup and diagnosis

Vitest tests close their tracked handles at per-test fixture teardown. A supported worker-scoped fixture defers directory removal until the worker shuts down, after all test/file outcomes including `aroundAll` teardown have settled. Its backing list is another concrete worker fixture, so each isolated file's fixture definition retains its own records and every registered worker scope is drained. Deletion requires the test, every enclosing suite, and its file to have explicit final `pass` states. Failed or unknown outcomes retain data; even a passing test in a failed file is retained conservatively. Thus `afterAll` sees closed handles and still-existing fixture directories, while successful files leave no fixture directories after worker teardown.

The repository and child regression explicitly select the existing default `forks` pool with normal per-file isolation. Do not run these fixtures in `vmForks` or `vmThreads`: Vitest 4.1.11 converts worker fixtures to file fixtures in those pools, which is too early to observe final `aroundAll` results. No private runner fields or custom reporter are used. Abrupt process termination and a runner that never executes worker teardown cannot guarantee cleanup; available temporary files remain available for manual diagnosis.

Before opening or deleting, the fixture checks its resolved temporary parent, original filesystem identity, random ownership marker, and absence of symbolic links/junctions or special files throughout the tree. No recursive deletion accepts a caller-provided path. These checks prevent accidental traversal in controlled tests; they are not a security boundary against a process racing filesystem changes.

Failed tests retain closed databases, resources and `failure.json` in their original temporary directory. Worker teardown flushes their paths to the native stderr stream because Vitest's per-test console transport has ended by then. The original test assertion stays visible. A close/ownership/cleanup failure also fails teardown and retains available files; it never triggers fallback deletion. Original close errors remain in the aggregate and its cause. Reporting errors join cleanup errors after every record is processed; they cannot erase retained files. Setup errors preserve the fresh directory. Inspect retained paths manually before any eventual removal. No personal data belongs in these fixtures or diagnostics.

The failure-retention regression runs three child Vitest files with one worker slot: body, `afterEach`, `onTestFinished`, `aroundEach`, suite `afterAll`, and connection-close failures; the exact independently discovered same-file `aroundAll` failure; and a wholly passing file. The parent requires exit 1, each original error, retained readable database/resource state, and deletion of the passing file's fixture after child exit. The `aroundAll` and passing paths come from owned report files, independently of console notices. A passing test in the failed file must retain its files too. This exercises isolated fixture definitions across multiple files and worker finalization; a startup error cannot satisfy it.

The child has a 30-second process bound and the containing test a 35-second bound. These bounds only govern this new subprocess test; no existing check timeout is changed. The direct retention demonstration and deliberate child failures retain their small synthetic diagnostic directories on successful outer runs, as explicit evidence of the failure lifecycle. Ordinary successful files leave no files or open handles after worker teardown. A failing cleanup is reported while other owned records still receive their own cleanup decision.

## Commands and coverage

Use pinned Node **24.19.0**, npm **12.0.2**, then `npm ci --ignore-scripts` and `npm run quality`. The new tests are part of existing `npm run test:coverage`; no new package or native installer is needed. Focused development command:

```text
npm test -- tests/sqlite-fixture.test.ts tests/sqlite-integration.test.ts tests/sqlite-lifecycle.test.ts
```

Measured on 15 September 2026 against accepted base `b20822413c91086b404035739cc61b48747d2c17`: the focused suite passes 18 tests. New helper coverage is 100% statements/branches/functions/lines for `database-scenarios.ts`; `sqlite-fixture.ts` is 98.24% statements, 93.10% branches, 100% functions and 98.11% lines. The exact candidate SHA and complete quality evidence accompany the PR outside Git; a commit cannot record its own SHA in its content.

The runner now enforces all-four 100% for the small scenario helpers, and 95% lines/statements, 90% branches and 100% functions for the filesystem lifecycle helper. Its uncovered line rejects a non-file/non-directory/non-link filesystem object; portable Windows/Linux tests exercise junction/link refusal but do not manufacture devices or sockets. The remaining uncovered branch is an already-closed tracked connection. These thresholds preserve substantive lifecycle coverage without claiming exhaustive operating-system failure simulation. All eligible `src` and tooling remain included, including unimported files; test fixtures retain their existing test-code exclusion.

These are helper baselines, not application durability or product readiness percentages. The current renderer/native feasibility modules still have no product persistence operations. The full source baseline is reported separately by `quality`; per-feature application thresholds must accompany the first real operation in its owning issue, with #13 integrating the runnable pipeline rather than treating synthetic revision tests as application coverage.
