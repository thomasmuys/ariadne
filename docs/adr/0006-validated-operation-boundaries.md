# ADR 0006: Validated operation boundaries

## Context

The First release has a desktop note and appearance bridge, one background
worker, and an internal managed-resource importer. Their TypeScript types do not
validate untrusted IPC or worker messages. A malformed reply can otherwise be
treated as a valid note, and a deep or cyclic editor value can reach recursive
parsing before the old serialized-size check.

## Decision

Use strict Zod 4 schemas for the operations that exist now. The neutral
`src/contracts` package may import only Zod as an external dependency; the
import boundary still rejects every other package and all application, platform,
and service imports. Desktop main and preload validate request and response
shapes. The background service validates jobs before queueing, worker envelopes
before dispatch, and kind-matched results before resolving. The internal resource
command remains worker-only and accepts trusted absolute source paths, including
valid Windows UNC paths. Its physical object-store checks remain authoritative.

An iterative editor admission budget runs before recursive schema or domain
parsing. Public invalid results keep the existing `reason` text field and add
bounded `fieldErrors` with stable code, path, and generic message. They never
include submitted document text, private paths, or raw Zod messages. Domain
parsers still decide item identity, editor semantics, resource names, media types,
and object keys; schema checks do not replace them. Persisted unsupported note
records remain raw and visible as an unsupported status with a fixed safe reason.

The appearance bridge keeps its existing `undefined` success value. Electron
does not preserve custom Error fields across `contextBridge`, so malformed
requests resolve to a schema-validated
`{ status, reason, fieldErrors }` result. The renderer maps that result to a
local typed validation Error for its existing save and retry UI. Service-internal
callers receive the same typed Error; the main IPC handler returns the invalid
envelope to direct authorized IPC callers.

## Alternatives

Keeping only TypeScript guards would retain shallow reply checks and incomplete
input admission. Putting Zod in domain modules would couple durable rules to a
transport library. Duplicating all editor semantic rules in wire schemas would
create conflicting authorities. Introducing HTTP, agent, or renderer resource
path routes now would grant capabilities outside the implemented product scope.

## Consequences and migration

No database, editor-document, or resource-object format changes. There is no
data migration. Existing content and unsupported raw records are retained.
Previously malformed requests now fail before fingerprinting, transaction
admission, object staging, or notification. A later adapter must reuse these
application operations and add its own authorization and transport admission.
The optional `fieldErrors` property and explicit invalid-read status are
additive within this same-build desktop bridge; existing callers retain
`reason` and unknown statuses already render as unavailable. An incompatible
wire change requires a new IPC channel version and an explicit compatibility
policy.
