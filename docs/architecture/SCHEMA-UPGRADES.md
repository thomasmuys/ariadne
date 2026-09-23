# Safe schema upgrades (catalogue A01 / #17)

## ADR: reserve, back up, then migrate

**Context.** Released format 1 stores the ARIA application identifier and the
single `ariadne_schema` row. Existing files must survive a failed application
upgrade. Feature schemas and durable user content arrive in later issues.

**Decision.** The primary store supports versions 1 through 11. Empty files with
zero identifiers and no application objects are initialized through version 1
and then the ordered migrations. Format 2 adds `ariadne_migrations`, recording
the version and immutable migration name. Each released step is append-only;
future changes add the next integer version and a retained prior-format fixture. Format 3 adds the [content identity and typed envelope](CONTENT.md), preserving the released v1/v2 migration steps and fixtures.
The metadata row, SQLite `user_version`, migration history and schema changes
commit in one transaction. The application identifier remains `0x41524941`.
Formats 4 and 5 add versioned note documents and durable note revisions;
format 6 adds [separate indexed links and memberships](RELATIONSHIPS.md).
Format 7 adds immutable resource object metadata, stable resource identity,
accepted current state and revisions, import intents, idempotency receipts, and
an outbox. Current and retained revisions reference object rows so SQLite
rejects deletion of still-referenced originals. The managed files remain
outside SQLite; interrupted imports retain their intent for a later retry
through the resource application operation.
Format 8 adds [append-only accepted history](../adr/0008-append-only-accepted-history.md)
guards to note/resource revisions and change sets, including insert conflicts
that would otherwise replace a historical row. It preserves their full
snapshot rows, receipts, outbox entries, pending resource intents and references
to originals.
Format 9 adds [durable container creation and membership history](../adr/0009-durable-container-memberships.md).
Existing membership pairs receive a deterministic revision-1 accepted change
set with actor `migration:v8`; existing project and collection content remains
intact without invented creation history. New container creation and membership
changes commit their current state, accepted history, receipt, and outbox entry
in one transaction. Detached memberships retain their head as a tombstone so a
later add advances the same pair's revision.
Format 10 adds [recoverable project deletion](../adr/0010-recoverable-project-deletion.md).
It backfills active lifecycle revision 1 for existing containers and retains
schema 9 creation and membership history. A frozen schema 9 fixture verifies
the backup, rollback after an injected version 10 failure, and same-file retry.
Format 11 adds [trusted accepted-change attribution](../adr/0011-trusted-change-attribution.md)
to note, resource, container, lifecycle, and membership change sets and to
pending resource import intents. Earlier rows retain their original actor and
time and receive an explicit `unknown` authorship class. The frozen schema 10
fixture includes accepted rows in all five families and verifies backup,
rollback after an injected version 11 failure, and same-file retry.
Each new format keeps a frozen prior-format fixture for upgrade tests. The
version 6 fixture contains synthetic notes, a link, and a membership, proving
the additive resource migration retains existing user relationships. The frozen
version 7 fixture also contains accepted note/resource history, two resource
originals, receipts, outbox entries and a pending import intent. Its upgrade
test checks all retained rows and the verified prior-format backup; injected
failure checks rollback and same-file retry.
The frozen version 8 fixture includes that accepted history and a project
membership. Its v9 upgrade test checks the backfilled membership, verified
backup, append-only guards, rollback, and retry on the same file.

Before an existing supported database changes, the connection takes a
`BEGIN IMMEDIATE` write reservation and revalidates its format. A separate
read-only connection executes `VACUUM INTO` into a newly allocated
`database/pre-upgrade-v<version>-<unique>/ariadne.sqlite`. This is a consistent
SQLite snapshot, including committed WAL content. The reservation prevents any
other writer committing between the snapshot and the upgrade. The backup is
reopened read-only, its prior version and integrity are verified, and its file
is flushed before the first migration write. Backup creation or verification
failure prevents the upgrade. Failed or incomplete backup directories remain
available for diagnosis; only a successfully verified snapshot is a recovery
candidate. Startup never overwrites an older backup.

SQLite documents the snapshot semantics in [VACUUM INTO](https://www.sqlite.org/lang_vacuum.html)
and the write reservation in [transactions](https://www.sqlite.org/lang_transaction.html).
The backup is logically consistent, not byte-identical: VACUUM can compact pages
and change implicit rowids. Durable application identities must use explicit
primary keys, as required by the architecture. This backup is the database only;
managed resource originals remain in place. Portable backups with a resource
manifest belong to #73.

**Alternatives.** Copying the main file alone can omit committed WAL pages.
Backing up before reserving the writer permits a gap with unprotected committed
writes. The driver's asynchronous backup API would require changing the current
synchronous store lifecycle; SQLite's synchronous snapshot operation preserves
that boundary. A reset or automatic restore could discard valid data and is
never a recovery strategy.

**Consequences.** Upgrades temporarily reserve the sole writer and require room
for a complete snapshot. Lock conflicts use the bounded busy policy in [WAL and serialized writes](SQLITE-WAL.md); migration callbacks are never replayed. Backups are retained without
automatic pruning. File flush and transactional rollback do not claim a full
power-loss/filesystem durability qualification. Neither Life Atlas nor editor
session content is migrated by this issue.

## Failure and recovery

An invalid owner, unsupported old/future version, inconsistent metadata or
migration history fails startup before migration. A future database must be
opened with a compatible application version; never lower its version markers.
A migration error rolls back every step and both version markers. Ariadne does
not open a replacement empty file or show the editor as if storage succeeded.
The startup message explains that existing data was not reset and that completed
pre-upgrade backups are retained beside the database.

1. Close Ariadne and other processes using the profile. Preserve the entire
   profile and any database journal/WAL companions before any manual repair.
2. Restore filesystem access if that was the cause. For an upgrade defect, use
   a reviewed corrected application and retry the same original file. A failed
   transactional upgrade leaves its prior format available for this retry.
3. If recovery from a verified snapshot is necessary, copy that snapshot into
   a **new recovery profile's** database directory. Keep the original profile
   untouched, including intervening changes and resource originals. Check the
   snapshot's SQLite integrity and supported version before opening the recovery
   profile with a compatible application. Never replace the original in place
   while Ariadne is running or silently select an older backup.
4. Compare the recovered content before making that profile the working copy.
   Keep the original until the user has verified recovery. Rich recovery UI,
   automated restore and portable resource manifests remain separate work.

## Evidence contract

`fixtures/primary-sqlite/version-1.sql` is a frozen SQL fixture of the released
format plus synthetic retained content. It is materialized as a real SQLite file
independently of today's migration code. Do not regenerate it from the current
store. `tests/sqlite-migrations.test.ts` covers upgrade/reopen, the verified old
snapshot, recovery into a separate directory, mid-upgrade failure and same-file
retry, backup I/O failure, future version byte preservation, invalid migration
history, write contention and WAL snapshot consistency under a competing writer.
The original transaction/lifecycle regression suite remains required.

The existing background and Forge packaged smoke now seeds that prior-format
fixture before launching the actual production worker. It verifies version 2
readiness, worker recovery, normal exit, preserved content and a single intact
version-1 backup after reopen. Fresh-file bootstrap remains covered by the
primary-store tests and the ordinary packaged-window launch.
