# ADR 0010: Recoverable project deletion

## Context

A note can exist without a project and can belong to several projects. Removing a project must not remove its canonical notes, other memberships, accepted history, or managed resource references. Schema 9 has immutable creation revisions and membership history that reference the project ID, so physical deletion would break both recovery and foreign keys.

## Decision

Schema 10 adds a current lifecycle head and append-only lifecycle change sets and revisions for containers. Existing projects and collections receive an active revision 1 baseline. A project delete or restore checks authorization and expected revision inside the content-owned write transaction, stores a receipt for retry, appends the accepted lifecycle revision, and writes a notification outbox entry atomically. Active reads, membership operations, and relationship traversal hide an inactive project. Its item and membership rows stay intact, so restore reopens the same identity and memberships.

## Alternatives

Physical deletion would require removing history or leaving broken references. Detaching every membership on deletion would rewrite organization state and make restoration ambiguous. Rebuilding schema 9's immutable creation tables would make the upgrade more invasive.

## Consequences and migration

Deleted projects still occupy storage and their historical references remain retained. Restore is an authorized application operation; the initial desktop control exposes deletion while keeping recovery possible through the same public command contract. Schema 9 files upgrade with a verified pre-upgrade backup; a failed migration leaves the source file at version 9 for same-file retry. Search or future derived views must apply lifecycle visibility before exposing IDs or counts.
