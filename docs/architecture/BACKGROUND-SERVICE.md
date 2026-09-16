# Background service (catalogue 194 / #15)

## Decision

Electron main owns one lazy Node worker thread and its bounded FIFO. The service
executes one job at a time with at most eight waiting jobs. Renderer and preload
remain sandboxed and expose only bootstrap metadata. The worker is bundled at
`dist/service/worker.cjs`, including in Forge distributions. No worker code or
database dependency is added to the renderer.

The internal application boundary hosts primary-store readiness, a bounded
checksum workload and the existing disposable SQLite feasibility operation.
Primary storage opens before the desktop window; see [SQLite storage](SQLITE-STORAGE.md).
Product operations extend this typed boundary through their owning service
modules. No arbitrary code, SQL, filesystem path, or job submission API is
exposed to the renderer. Paths are supplied only by trusted desktop composition
or test tooling, never content. The original native feasibility CLI is retained.

## Lifecycle and failure semantics

Each submission returns a result promise and cancellation handle. Queue overflow,
invalid CPU payloads, cancellation, operation failure, worker loss, and shutdown
have stable error codes and sanitized messages. CPU input is capped at one MiB of
UTF-16 code units and ten million rounds. Cancelling a waiting job removes it;
running CPU work observes an atomic shared flag without needing its blocked event
loop. Synchronous SQLite work completes its transaction before returning. The
primary connection remains worker-owned until shutdown; disposable probes close
their separate connections per operation. Cancellation cannot undo a committed
operation and does not relabel a completed database operation as cancelled.

An uncaught worker error or exit settles all outstanding requests as uncertain
worker failures. Nothing is automatically replayed. A later explicit submission
creates a replacement worker. There is no automatic restart loop or durable job
queue; pending work is session-only.

Electron's `will-quit` hook runs after window unload confirmation. It stops
admission, rejects waiting jobs, signals CPU cancellation, and waits for worker
exit. After five seconds it requests forced termination. Forced termination is
reported as worker failure, never successful rollback. Choosing Keep editing in
the existing unsaved-session dialog never stops the service.

## Alternatives, consequences, and migration

A worker thread is the smallest boundary that keeps synchronous database/CPU work
off both renderer and main event loops. It shares the main OS process: a native
process crash can still end the application. A utility process would add stronger
native-fault isolation and IPC complexity; adopt it behind this service boundary
if real native-fault requirements justify that cost. No personal-data migration
is required to change this execution host. The primary connection and transaction
contract are defined in #16; WAL/write policy and durable retry requirements
remain downstream (#18 and its successors).

## Verification

`npm test -- tests/background.test.ts` exercises real worker queue capacity,
queued/running cancellation, sanitized errors, uncaught-error and exit recovery,
and cooperative/forced shutdown. `npm run build`, `npm run desktop:install`, then
`npm run test:background` runs the built Windows Electron app with an external
synthetic profile: SQLite feasibility in the worker, six real character inputs
during CPU load with bounded observed round-trip latency, cancellation, unsaved
Keep editing, worker termination/recovery retaining editor text, and normal exit.
The inspector supplies dialog choices; native dialog interaction is not measured.
This is a bounded acceptance observation, not a statistical performance benchmark.

The existing Windows `test:packaged` also runs this acceptance against the actual
Forge executable. JSON and logs remain in its external evidence directory and are
retained by the existing CI artifact upload. Background acceptance does not
replace the existing packaged UI smoke or installer proof.
