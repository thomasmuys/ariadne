# ADR 0009: Durable container and membership operations

## Context

Schema 6 stores current project and collection memberships as unique pairs.
It has no pair revision, accepted history, or idempotency receipt. New container
creation also needs a durable record that can be attributed and retried.

## Decision

Schema 9 gives each container creation one revision-1 snapshot and change set.
Each membership pair has an independent head and accepted change-set sequence.
Detach keeps a tombstone head while removing the current membership row; a
later attach advances that pair's revision. Application operations authorize,
check the expected revision, and commit current state, accepted history,
receipt, and outbox together.

## Alternatives

Deleting a pair's head on detach would reset its revision and lose continuity
across reattachment. Treating the whole container as one revision would make
independent membership changes conflict. Fabricating creation history for
legacy containers would claim an actor and acceptance event that never occurred.

## Consequences and migration

The v8-to-v9 migration backfills existing membership pairs as attached at
revision 1 with actor `migration:v8` and deterministic change-set IDs. Legacy
container content stays intact without creation history. A verified v8 backup
precedes the transactional migration; failure rolls back schema, backfill, and
version markers so the original file can be retried. Removing this feature
later requires an explicit history-retention decision, not deletion of the
tables or user content.
