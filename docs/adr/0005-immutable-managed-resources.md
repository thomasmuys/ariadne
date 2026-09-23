# ADR 0005: Immutable managed resource originals

## Context

Media bytes need an identity and lifetime independent of the content item that
uses them. SQLite can commit metadata atomically, but it cannot commit a copied
file in the same transaction. Retrying an interrupted copy must never replace a
previously accepted original or give the same resource ID different bytes.

## Decision

Give each cataloged resource an opaque UUID and keep its original in the
per-user managed resource store under a key derived only from its SHA-256 digest.
The resource's name, media type, size and revision metadata live in SQLite,
separate from item payloads and from the immutable object. An import first
records a durable intent, copies into an exclusive staging file, binds the hash
and size once, verifies and publishes the original without replacement, then
commits the resource, revision, change set, receipt and notification in one SQLite
transaction. The stage and final linked file are flushed before that commit.
A retry of a bound intent uses only the bound bytes; a missing or
corrupt staged/final object leaves the intent recoverable rather than reopening a
possibly changed source. An unbound intent has no promised digest, so a retry
stages the then-current source as a new attempt and retains interrupted stages.
Before acceptance, the worker removes a verified matching bound stage so its
writable hard-link name cannot mutate the accepted original. Unsafe or
unclassified stages remain pending; a corrupt but provably separate stage is
retained as an orphan while a verified final object can be accepted.

## Alternatives

Keeping bytes in item payloads would couple identity and retention to one item.
Replacing a file in place would break history and deduplication. A database BLOB
would put large originals into the primary SQLite file and its upgrade backups.
Treating the file copy as part of the SQLite transaction would falsely promise
atomicity across two stores.

## Consequences and migration

Schema 7 adds resource objects, catalog records, revisions, import intents,
receipts and an outbox without rewriting prior content. Current and retained
resource revisions reference object hashes, so their originals are pinned by
foreign keys. There is no object garbage collector in this increment. Failed
imports can retain stages or published but uncataloged objects; future cleanup
must prove that an object is unreferenced by both current state and retained
history before deletion. The later portable backup manifest (#73) must include
every such required original. Resource paths remain inside the trusted worker;
renderer and external adapters receive metadata and availability states, not
physical paths. A failed schema upgrade follows the existing verified backup and
same-file retry path.

Node cannot flush the containing directory on the tested Windows runtime
(`fsync` returns `EPERM`). An exclusive hard link and file flush cover normal
process interruption, but they do not prove final-name durability across a
sudden power cut. Resolution reports a missing object explicitly if that entry
is lost. A stronger native Windows guarantee requires separate validation.
GitHub #284 tracks that platform-specific work.
