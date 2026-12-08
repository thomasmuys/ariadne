# ADR-0002: Hybrid Project Storage

**Status:** Accepted
**Scope:** Durable Project metadata and application projections

## Context

Human-readable files are portable, inspectable, recoverable, and compatible with ordinary backup/version-control tools. They are not ideal for fast global queries, graph traversal, semantic retrieval, high-volume event history, connector cursors, or concurrent application updates.

A database-only design is operationally convenient but makes Project recovery and portability depend on application database and schema.

## Decision

Ariadne uses a hybrid storage model:

- portable `.ariadne/` **Project Control Folder** stores durable, human-readable Project metadata;
- application database stores operational data and fast projections;
- indexes serve full-text, graph-like, and semantic retrieval;
- heavy, derived, or cache-like data may live outside Project folder;
- database/index can be partly rebuilt from Project Control Folder;
- future hosted mode uses same logical model with different storage adapter where needed.

Project Control Folder is recovery-oriented authority for selected durable Project metadata. Authority must be specified per data category; this ADR does not claim every Project-related record is file-authoritative.

## Candidate Project Control Folder content

- schema and Project identity;
- purpose, goals, and success criteria;
- Playbook references;
- Workstream identities and durable summaries;
- accepted decisions;
- Pinned Memory;
- important artifact references;
- portability and privacy settings.

Likely excluded:

- credentials and tokens;
- raw email/feed caches;
- embeddings and search indexes;
- large binary duplicates;
- transient Agent Run streaming events;
- connector cursors and retry state;
- machine-specific paths unless explicitly portable.

## Consequences

Positive:

- inspectable and portable Project state;
- credible recovery path when app DB is lost;
- Git-friendly potential for selected metadata;
- fast global views and search remain possible;
- storage adapters can evolve.

Costs:

- two representations require authority and synchronization rules;
- atomic file writes and partial failure handling;
- file schema migrations;
- external edits and conflicts;
- need to prevent index/projection drift;
- global personal domains do not naturally fit one Project folder.

## Invariants

- Project Control Folder format is versioned.
- Writes must be atomic or recoverable.
- Derived projections record source version/checkpoint.
- Rebuild process reports lost non-portable data explicitly.
- External edits never bypass validation silently.
- Secrets never enter portable folder by default.

## Follow-up decisions

- Exact folder schema and file split.
- One-way projection versus supported external editing.
- Conflict and locking strategy.
- Flush guarantees between DB and folder.
- Migration and rollback.
- Global registry/personal-data portability.
- Git ignore and change-noise policy.

Validation: [`../planning/validation-spikes.md`](../planning/validation-spikes.md), Spike 8.
