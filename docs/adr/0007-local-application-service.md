# ADR 0007: Local application service and authorization seam

## Context

The desktop worker dispatched directly to note and resource operations, while appearance preferences had a separate desktop call. The owning modules already provide validated commands, revision checks, idempotent receipts, transactional history and outbox writes, and recoverable managed-object import. A future HTTP or MCP adapter needs the same callable behavior and a single authorization boundary. The current SQLite store rejects nested transactions.

## Decision

Expose the callable `ApplicationService` type from `src/service/index.ts`. Trusted service composition binds a synchronous narrow authorization port and the current feature operations; construction is private to the service side of the import boundary. The worker and desktop appearance adapter dispatch through bound service instances. The only accepted actor today is `local:owner`, bound to the same actor used for persisted note and resource attribution. External identities and credentials require their own later capability work.

The service checks authorization before reads, lists, imports and writes. A denied item read looks missing, and lists remove denied items before returning entries or counts. Save requires both write and read scope because stale conflicts and receipt replays include note snapshots. Both permissions are checked again inside the note repository's transaction, before receipt and current-state reads. `note:notifications` and `resource:notifications` grant the complete global feed, including all IDs and sequence positions; item-scoped policies must deny that capability. A page-level item check adds defense in depth but cannot establish full-feed scope because a caller may start after hidden events. Resource import permission is checked inside each of its three transaction callbacks, including final acceptance. The existing feature operation still owns validation, domain outcomes and transactional writes. A shared typed authorization error reaches the worker as a redacted `forbidden` code, including revocation during a transaction. Import source paths remain internal worker inputs.

The note and resource feature operations each own their existing SQLite transaction callbacks. They preserve each feature's state, revision, change set, receipt and outbox atomicity. There is no current cross-module write to wrap. A future operation spanning modules must coordinate one explicit application-layer transaction using session-bound repositories; chaining the existing feature operations would attempt nested transactions and is not atomic.

## Alternatives

A new generic SQL transaction API in the service would expose infrastructure through the public contract. Duplicating feature validation and write logic in the facade would create a second authority. Adding HTTP/MCP endpoints or renderer resource paths now would expose capabilities with no present user flow.

## Consequences and migration

No database, editor document, or managed-object format changes; existing content and durable history remain intact. The service introduces no new resource references. Existing note and resource idempotency and recovery stay in their owning modules. A policy revoked after an authorized resource import has recorded an intent may leave that recoverable intent, but cannot accept metadata, history or outbox rows; a same-key authorized retry can finish it. The current relationship reader already supports authorization-filtered pagination, but no desktop neighborhood operation exists; its service method belongs with a real caller and scope contract. Future adapters must receive a credential-bound service from trusted composition once external identity exists. Item-scoped feeds will need an opaque per-scope cursor before they can expose partial results.
