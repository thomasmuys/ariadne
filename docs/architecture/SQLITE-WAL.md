# WAL and serialized writes (catalogue 196 / #18)

## ADR: one writer, bounded waits, retained WAL

**Context.** The background worker already owns the primary database. Readers
must coexist with commits, while competing writes and shutdown must have a
bounded, explicit outcome. Schema upgrades must retain their protected backup.

**Decision.** After validating/upgrading the existing format, the store enables
and verifies `journal_mode=WAL`, `synchronous=FULL`, and an automatic passive
checkpoint every 1000 pages. Format 2 and its schema are unchanged. The upgrade
reservation, consistent snapshot, verified backup and atomic migration remain
in their original order; rejected incompatible files never have their journal
mode changed. Existing rollback-journal files switch on successful open.

The worker is the production connection owner. Feature repositories submit
synchronous transaction callbacks through `SqliteStore.write`, an explicit FIFO
queue with at most eight waiting entries. A failed entry rolls back and rejects
its own promise; later entries continue. Promise fulfillment follows commit.
No application callback is retried. Each transaction takes `BEGIN IMMEDIATE`
before invoking its callback, with SQLite's busy handler bounded to 250 ms.
This permits a competing process to release its reservation without restarting
application logic. A remaining lock conflict rejects the operation before its
callback runs. Other errors propagate without retry. The synchronous transaction
entry remains for immediate infrastructure work and rejects attempts to bypass
a pending queue. Nested/async callbacks and escaped sessions remain invalid.

Graceful close rejects queued work that has not started, requests a TRUNCATE
checkpoint with the same busy bound, and closes the handle even if checkpointing
throws. An executing synchronous transaction finishes before the worker handles
shutdown; a forced worker/process exit provides no success/rollback claim and
never triggers replay. `checkpoint()` exposes passive progress; `close()` returns
the truncation result to infrastructure callers. A held reader may prevent full
checkpointing: `busy` or partial progress means the WAL must be retained. Failure
to truncate is not failure of a previously committed transaction. Never delete
`-wal` or `-shm` companions manually, including during backup/recovery. Long-lived
read transactions can grow the WAL; readers should release snapshots promptly.

**Supported storage.** Use a local, writable filesystem on the same computer,
with reliable file locking and shared memory, outside synchronized folders.
The supported desktop profile is the local per-user application-data directory
on Windows NTFS; Linux CI exercises local temporary storage. UNC paths and
parent junctions resolving to UNC are rejected before opening. Mapped network
drives, cloud-sync folders, removable media, and remote mounts are unsupported;
path checks cannot reliably identify all of those configurations, and successful
WAL activation does not certify their locking/durability. Keep profiles on the
supported local volume; move/export only with the application closed and retain
all database companions. No fallback to rollback mode or new empty file occurs
when WAL configuration fails.

**Alternatives.** Unbounded retries can freeze service work. Retrying complete
callbacks risks duplicated side effects. Multiple application writers duplicate
coordination and increase contention. Forcing checkpoints despite held readers
would delay shutdown indefinitely. NORMAL synchronization trades durability for
throughput; FULL is the conservative starting policy.

**Consequences and migration.** No content/resource schema, public UI/agent SQL
capability, package dependency, or document format is added. Queue/checkpoint
methods are infrastructure contracts; future application operations still own
authorization, revision checks, history and post-commit notifications. Managed
resource originals are unaffected. WAL is a persistent journal setting rather
than a schema version. Any future journal-policy change must happen with other
connections closed and preserve committed WAL pages. Rollback or removal of this
feature must not discard companions or user content.

## Evidence and limits

`tests/sqlite-wal.test.ts` uses real SQLite connections and child processes for
snapshot reads across queued commits, FIFO failure isolation, queue saturation,
bounded competing-writer success/failure, shutdown rejection, held-reader
checkpoint results, truncation, and reopening after forced termination with
spilled uncommitted WAL pages. It verifies committed rows survive, uncommitted
rows disappear, subsequent writes work, and `integrity_check` succeeds.
`primary-storage`, `sqlite-migrations`, and `background` regressions retain the
prior-format backup, rejected-format preservation and worker restart guarantees.
This is process-interruption evidence, not a power-loss, hardware, arbitrary
filesystem, disk-full, or kernel-crash qualification. There is no new user screen.

Policy references: [SQLite WAL](https://www.sqlite.org/wal.html),
[busy timeout](https://www.sqlite.org/pragma.html#pragma_busy_timeout),
[checkpoints](https://www.sqlite.org/pragma.html#pragma_wal_checkpoint), and
[synchronous](https://www.sqlite.org/pragma.html#pragma_synchronous).
