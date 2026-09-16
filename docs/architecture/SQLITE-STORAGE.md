# Primary SQLite storage (catalogue 195 / #16)

The production desktop opens `database/ariadne.sqlite` beneath the configured
personal-data root before displaying a window. Its existing background worker
owns the connection. Renderer/preload expose no SQL, database path or storage
handle. Failure to open or validate the file prevents startup and displays a
sanitized recovery message; it never substitutes an empty database or resets
content. The editor remains session-only until its owning persistence features
arrive.

The current supported formats, upgrade transaction, pre-upgrade backup and recovery steps are documented in [schema upgrades](SCHEMA-UPGRADES.md). The version-1 decision below records the original released baseline; current format is version 2.

## Transaction and lifetime contract

`src/service/infrastructure/sqlite-store.ts` is an infrastructure boundary for
future feature repositories. It uses the already pinned better-sqlite3 driver;
no dependency or compiler exception is added. Domain/application modules depend
on narrow repository ports, not this SQL interface. SQL must be static,
repository-owned text with bound values. This is not a query API for documents,
UI, agents or other untrusted callers.

Each connection enables and verifies foreign keys before any operation. A
synchronous `transaction` callback owns the complete commit/rollback boundary.
Thrown errors and commit-time constraint failures roll back the whole unit.
If SQLite automatically rolls back (including a ROLLBACK conflict policy), the
session rejects further operations and the callback cannot report success, even
if it catches the original error. Nested transactions and asynchronous callback
results are rejected. Session
access expires on callback return, including failure; closing a connection during
an active transaction is rejected. `close` is idempotent, and access after close
fails. Read sessions allow read-only SELECT/WITH statements; writes accept a
bounded set of repository DML/DDL statements. Neither exposes raw connection,
transaction control, PRAGMAs, ATTACH or a multi-statement exec operation.

The desktop supplies the path at worker construction. The internal
`storage-status` job confirms readiness, without returning paths. Graceful
shutdown closes the store before the worker port. A failed worker still reports
uncertain lost work and never replays it; a later explicit job creates a worker
that reopens the same file. Forced worker termination does not claim a successful
rollback or replace the file.

## ADR: first durable format and persistence interface

**Context.** SQLite/native loading is already verified, but the earlier Drizzle
adapter is deliberately a feasibility fixture and its inferred query types have
not passed the strict compiler. The application needs a real connection and
atomic write boundary before feature schemas and upgrade policy are introduced.

**Decision.** Use the existing typed better-sqlite3 boundary directly, with
runtime row validation at repository boundaries. Do not expand the fixture
Drizzle adapter into a general ORM. Version 1 owns only `ariadne_schema`, a
singleton metadata row. Both its version and SQLite `user_version` equal 1;
SQLite `application_id` is `0x41524941` (`ARIA`). Initial metadata and identifiers
commit together. Only an empty SQLite file with zero version/application ID may
be initialized. Existing files must match both identifiers and the one expected
metadata row. Unknown, future, inconsistent and nonempty unrecognized formats
are rejected without mutation. A failed initial creation can leave an empty
file; reopening retries initialization without deleting it.

**Alternatives.** Reusing the disposable probe schema would make test data a
product contract. Adopting unchecked ORM types would weaken compiler guarantees.
Premature content/history tables would preempt the owning feature issues.

**Consequences and migration.** This introduces a versioned durable metadata
format and one production file, with no user-content or Life Atlas migration.
Feature schemas, current records, history and review state must use this same
transactional store as their operations arrive. Future ORM adoption can replace
repository implementations without changing the file; it requires independent
strict-type verification. #17 implements ordered upgrades, supported prior-format
fixtures, pre-upgrade backup and recovery. It updates both version markers
atomically. #18 owns WAL, supported filesystem policy, bounded busy retries,
write-queue guarantees and interrupted-write/checkpoint evidence. Until then,
SQLite's default rollback journal is retained and lock conflicts fail immediately
(`timeout: 0`); no automatic retry is made. The original #16 evidence does not claim #17/#18
acceptance or establish power-loss durability evidence.

## Verification

`npm test -- tests/primary-storage.test.ts tests/background.test.ts` covers real
atomic related writes, exception/immediate/deferred-constraint rollback,
foreign-key enforcement after reopen, lock failure, expired sessions,
asynchronous/nested transaction rejection, actual separate-process reopen,
worker shutdown/reopen, malformed files, incompatible metadata and connection
failure. Rejected existing files are compared byte-for-byte, and real read-only
handles verify retained SQLite integrity. The shared SQLite fixture owns all
synthetic files and retains failures outside Git.

The existing `test:background` / Forge `test:packaged` acceptance also observes
primary-store readiness, reopening after forced worker replacement, and the
same production file after process exit. It retains those observations and
bundle hashes alongside existing typing/cancellation evidence. Its synthetic
profile is external to Git and application installation files. Native loading
and UI responsiveness are runtime observations, not inferred from unit tests.
