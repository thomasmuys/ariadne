# ADR 0002: Versioned application editor document

## Context

Typed content initially stored notes as plain `{text}`. The Tiptap proof has a
useful structured vocabulary, but its raw JSON is tied to editor extensions and
does not define persistence compatibility or unknown-node behavior.

## Decision

Note payload version 2 stores an application envelope with editor format version
1 and a validated document tree. The content domain owns the codec, stable
item-reference and anchor ID rules and deterministic plain-text extraction. The renderer
adapts this vocabulary at its editor boundary. Unknown versions/nodes retain
their raw record and are visibly unsupported.

## Alternatives

Storing Tiptap JSON directly would make extension changes implicit migrations.
Keeping plain text would discard tables, formatting and references. A generic
plugin document registry would add variation before it exists.

## Consequences and migration

SQLite schema 4 migrates v3 `{text}` notes atomically after a verified backup.
An invalid old note fails the upgrade without partial conversion. Other content
types and future records remain untouched. Later writing operations must use
the shared authorization, revision, idempotency and history boundary. Rich UI
support for item references needs an editor extension; resource references,
anchor navigation and richer export targets require separate versioned behavior
when introduced. The ID-bearing anchor node itself is reserved in this format.
