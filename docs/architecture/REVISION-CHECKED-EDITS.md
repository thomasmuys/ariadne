# Revision-checked accepted edits (#30)

Accepted content mutations declare the revision they were based on. Note and
container creation, and trusted managed-resource import, require revision 0.
Notes saves, project delete/restore, and membership add/remove require the
caller-observed revision of their stable item or pair. Resource import allocates
a new server-owned ID; its revision-0 command creates an immutable original and
does not update an existing resource. Appearance preferences are local settings,
outside the accepted content revision/history contract.
The constant revision-0 field is excluded from the resource import retry
fingerprint, preserving the earlier command identity for pending schema-11
intents and receipts. A bound import can therefore finish after an application
upgrade even when its original source file is gone.

Each owning operation rechecks authorization and the expected revision inside
its SQLite `IMMEDIATE` write transaction. A stale note save returns the requested
historical base and current note. A stale membership change returns base and
current pair states, including detached state. A stale project lifecycle change
returns base and current container plus the active flag, so deletion is visible
in the conflict without changing the stable ID. A base is `null` when the
requested positive revision has no retained history. Revision 0 for a membership
pair is its initial detached state. Application authorization checks read and
write access before returning any conflict snapshots or retry receipt, including
when the caller's access changes between admission and transaction execution.

Accepted head, immutable revision/change-set history, idempotency receipt, and
outbox entry commit in one transaction. A conflict commits none of them. The
managed resource bytes retain their separate recoverable intent/publication
lifecycle. No schema migration is needed: membership and lifecycle history
already retain the states required for conflict responses. The two-connection
race test releases writers from a shared barrier after both read the same note
revision and checks the losing result and durable state after reopening SQLite.
Older upgraded containers have a lifecycle baseline but may have no creation
snapshot; their retained current container metadata supplies that baseline's
unchanged title and description.
