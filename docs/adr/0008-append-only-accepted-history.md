# ADR 0008: Append-only accepted history

## Context

Schema 7 already commits each accepted note or resource snapshot, its per-record
revision, one change set, receipt and outbox entry with current state. Its
historical rows could still be changed or deleted through SQL. Resource revision
updates alone had an immutability trigger.

## Decision

Keep full snapshots at each accepted per-record revision and one accepted change
set for each current note or resource operation. Schema 8 rejects updates and
deletes on both revision tables and both change-set tables. Insert guards also
reject conflicts with any accepted primary or unique key: SQLite can otherwise
delete and replace a row through `INSERT OR REPLACE` without firing a delete
trigger when recursive triggers are off. Existing resource
object foreign keys continue to retain originals referenced by current state or
any retained revision. Pending import intents remain separate from acceptance;
proposal lifecycle is separate work.

## Alternatives

An event-only log would require replay to recover a record and would replace the
released snapshot model. A generic cross-type history framework would add
contracts before grouped operations and other record types exist. Both expand
the migration and recovery risk without improving the current note and resource
write paths.

## Consequences and migration

The additive v7-to-v8 migration adds only triggers and leaves all rows intact.
A verified v7 backup precedes the transaction; failure rolls back the triggers
and version markers so the same file can be retried. The frozen v7 fixture tests
preservation, failure, retry and retained originals. Restore appends a future
accepted revision; it must not edit an old snapshot. Broader record types and
grouped cross-type changes require their own contract and migration. A database
backup does not include managed original bytes; a portable manifest is separate
work.
