# ADR 0003: Durable note preview transaction

## Context

The editor document from ADR 0002 had no accepted desktop write path. A note
preview needs stable identity, revision checks and a recoverable result when a
worker commits but the reply is lost. Existing v4 notes have content but no
revision row.

## Decision

The content module exposes one note command operation for create and save. A
strict Zod boundary accepts only a title, the versioned editor document, an
expected revision and a scoped retry key. The trusted worker supplies the local
actor, UUIDs, time and command fingerprint. Item references and resource or path
inputs are rejected for this preview.

SQLite schema 5 keeps the accepted v2 note payload in `content_items`. Each
accepted command also writes `note_heads`, an immutable `note_revisions` row,
`note_change_sets` metadata, an actor/key `note_receipts` result and a
monotonic `note_outbox` entry in one immediate transaction. The receipt is
checked before the expected revision, so repeating a committed request returns
its original note and sequence even after later revisions. A changed command
with the same key fails. The desktop adapter sends a live notification only
after the worker returns a committed, non-replayed result. Reopening or focusing
a note reads accepted state to detect missed notifications.

## Alternatives

Saving directly from the renderer would bypass validation and history. A
current-row-only update would lose the base needed for conflicts and recovery.
Publishing an in-memory event inside the transaction could announce work that
later rolls back. A generic operations framework would expand the contract
beyond the single note variation being exercised.

## Consequences and migration

The additive v5 upgrade backs up prior files and seeds revision 1 for supported
v4 notes without rewriting their content. Unknown or unsupported rows remain
raw and appear as unavailable entries in the workspace. Failed upgrades retain
the original file and its backup; same-file repair and separate recovery are
tested against the released v4 fixture. Note drafts remain in the active
renderer session, carry their accepted base revision, and cannot silently
overwrite a newer accepted revision. This preview has no project membership,
resource ownership, proposal/restore UI or external agent adapter. Broader
shared operations and history remain separate work.
