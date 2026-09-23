# Ariadne architecture foundation

Status: implementation direction for the First release. B01 adds the runnable quality scaffold described in `../quality/QUALITY.md`; the TypeScript source environments and public entrypoints are described in `TYPESCRIPT.md`. Renderer development and local production assets are described in `VITE.md`. The mounted React renderer, local item routes and recovery behavior are described in `REACT.md`. The isolated Windows runtime, application origin and bootstrap bridge are described in [ELECTRON.md](ELECTRON.md). [NATIVE-SQLITE.md](NATIVE-SQLITE.md) records the disposable native database proof and the explicit limitation on Drizzle's upstream type inference. Feature modules arrive with their assigned issues. Technology candidates retain the feasibility gates in the issue backlog.

The production connection lifecycle, transaction boundary and initial durable format are described in [SQLite storage](SQLITE-STORAGE.md). Supported versions, consistent pre-upgrade backups and recovery are defined in [schema upgrades](SCHEMA-UPGRADES.md). Writer admission, supported local storage and checkpoint policy are defined in [WAL and serialized writes](SQLITE-WAL.md).

The stable identity and typed payload foundation is described in [Content](CONTENT.md). The application-owned note document and export boundary are described in [Editor format](EDITOR-FORMAT.md).
The first accepted desktop note operation, its schema 5 transaction and draft protection are described in [Durable note preview](NOTE-PREVIEW.md) and [ADR 0003](../adr/0003-durable-note-preview.md).
Separate schema 6 links and memberships, their bounded read contract and transaction-bound writes are described in [Relational relationships](RELATIONSHIPS.md) and [ADR 0004](../adr/0004-relational-relationships.md).
Schema 7 managed resource originals, recoverable import intents and retained-object rules are described in [Resources](RESOURCES.md) and [ADR 0005](../adr/0005-immutable-managed-resources.md).
Strict operation admission and response validation for the implemented desktop, worker, and internal resource paths are described in [ADR 0006](../adr/0006-validated-operation-boundaries.md). Neutral `src/contracts` imports only Zod from external packages; domain modules remain independent of it.
The callable local application-service contract, authorization checks, and current transaction seam are described in [ADR 0007](../adr/0007-local-application-service.md). Worker and desktop appearance dispatch use this contract; feature modules continue to own writes.
Recoverable project deletion and schema 10 lifecycle history are described in [ADR 0010](../adr/0010-recoverable-project-deletion.md). Canonical notes and memberships remain available when a project is deleted.
Schema 11 accepted-change attribution and the trusted actor boundary are described in [ADR 0011](../adr/0011-trusted-change-attribution.md). External authentication remains assigned to #83.
Expected-revision checks and historical conflict responses for accepted edits are described in [Revision-checked accepted edits](REVISION-CHECKED-EDITS.md).

## Structure

The per-user storage root and separation of database, managed resources, cache, logs and local credentials are defined in [PERSONAL-DATA.md](PERSONAL-DATA.md). Application source and installation files remain independent of personal content.

The renderer's semantic theme tokens, responsive shell and Radix interaction ownership are described in [UI-FOUNDATION.md](UI-FOUNDATION.md).
The bounded Tiptap/ProseMirror editor, session-only drafts and pending incoming-revision policy are described in [EDITOR.md](EDITOR.md).
The main-owned bounded Node worker, cancellation, shutdown and failure semantics are described in [BACKGROUND-SERVICE.md](BACKGROUND-SERVICE.md).

Use one local application with clear internal modules, rather than distributed services. Separate processes only where desktop security, isolation, or blocking work requires them. Do not create a generic plugin framework, an event-sourcing platform, or dozens of empty packages before a feature needs them.

```mermaid
flowchart TD
  UI[React desktop UI] --> IPC[Validated desktop adapter]
  HTTP[Authenticated local HTTP adapter] --> APP[Application operations]
  MCP[External-agent MCP adapter] --> APP
  IPC --> APP
  APP --> DOMAIN[Domain modules]
  APP --> PORTS[Storage, resource, clock and notification ports]
  INFRA[SQLite, resource files and workers] -. implements .-> PORTS
  ROOT[Desktop composition root] -. wires .-> APP
  ROOT -. wires .-> INFRA
```

The arrows show source-code dependency direction, not runtime execution order. Adapters map transport data into operations; infrastructure implements application-owned ports. The composition root knows concrete implementations. Domain modules know neither the database driver nor UI framework.

## Module responsibilities

| Boundary                  | Owns                                                           | Does not own                                  |
| ------------------------- | -------------------------------------------------------------- | --------------------------------------------- |
| Content                   | Stable identity, common item lifecycle, type contracts         | Every feature's internal implementation       |
| Writing                   | Document schema, editing operations, plain-text extraction     | Direct database writes from editor callbacks  |
| Projects and collections  | Membership, sections, organization                             | Ownership/deletion of referenced shared items |
| Tasks                     | Task state and valid transitions                               | A separate task copy for every view           |
| Connections               | Explicit links, backlink queries, bounded traversal            | Unbounded graph loading or mandatory taxonomy |
| Resources                 | Immutable originals, import lifecycle, retained references     | Personal content in the source repository     |
| Change history and review | Revision/change-set lifecycle, pending/accepted state, restore | An alternate set of domain mutation rules     |
| Search                    | Indexed queries, identity candidates, pagination               | Canonical content or an authorization bypass  |
| Agent access              | Client identity, scopes, transport contracts                   | A second business-logic implementation        |

These are logical ownership boundaries. Combine tightly related code in a package where practical; split deployment units only when measured needs justify it. Introduce modules along the execution plan, not all at once.

## Enforceable boundaries

1. Strict TypeScript and explicit public module exports. `src/renderer`, `src/service`, and `src/contracts` have separate compiler environments and enforced dependency directions; see [TypeScript commands and boundaries](TYPESCRIPT.md).
2. Lint/import graph checks for forbidden framework imports, internal cross-module imports, and cycles. TypeScript aliases alone do not enforce these boundaries.
3. Contract tests demonstrating equivalent application behavior through desktop and agent adapters.
4. Database constraints and real SQLite transaction tests, including stale revisions and atomic multi-item failures.
5. Versioned schema/editor fixtures exercising supported upgrades and failed-upgrade recovery.
6. Packaged Windows smoke checks for native dependencies, persistence, relaunch, and recoverability.
7. Representative performance fixtures for pagination, query counts, resource work, and typing responsiveness.

Tests should detect a meaningful failure, not mirror function internals. A high coverage percentage is not sufficient evidence. Introduce mandatory commands as runnable checks, not placeholder success jobs. Keep platform-specific checks on a suitable runner.

The [SQLite test fixtures](../quality/SQLITE-FIXTURES.md) provide isolated temporary databases/resources, tracked connection restart, synchronous transaction helpers, named failures and deterministic stale-write scheduling. Their synthetic current/history examples demonstrate the harness; feature modules must test the actual application operations they own. These helpers do not establish production transaction, migration or WAL policy.

## Changes across modules

Use explicit application operations such as creating a note with links or accepting a grouped proposal. Resolve permissions and expected revisions before committing, and enforce them within the transaction where needed. Commit state, history, and durable event sequence together. Publish notifications after commit. Side effects that cannot participate in the database transaction need a recoverable lifecycle; never pretend a file write and database write are atomic together.

Use the same rule implementations for direct UI changes, agent proposals, accepted proposals, restores, and imports. Different entry points may have different allowed capabilities, but they must not contradict the invariants.

## Long-term change strategy

- Keep serialized data formats and public operation contracts versioned. Make compatibility and migration support explicit.
- Preserve fixture databases/documents from supported previous versions. Verify a restore using a fresh workspace.
- Prefer additive migrations where practical. Rehearse destructive transformations on disposable copies and preserve a recoverable original.
- Give features narrow ownership. A removal first disconnects presentation and behavior; retained data needs an explicit preservation/export/migration policy.
- Keep search indexes, thumbnails, and caches rebuildable. They are never the only source of personal information.
- Write short ADRs for choices that are expensive to reverse, including consequences and exit paths. Review architecture at usable checkpoints, using real friction rather than speculative generalization.
- Keep dependencies few, pinned, and updated through the same review/test pipeline. Replace technology behind real boundaries instead of claiming every dependency can be swapped without work.

No architecture guarantees that future changes will never break. These boundaries, compatibility fixtures, independent reviews, and recovery paths make failures easier to detect, contain, and repair.
