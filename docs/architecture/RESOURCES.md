# Managed resource originals (#24)

`src/service/modules/resources/index.ts` is the public service contract. A
resource has a stable UUID that is independent of any content item, filename,
project or object hash. Its metadata includes an original name, media type,
SHA-256 digest, byte length, timestamps and a positive revision. The immutable
original is a separate managed object; equal bytes share an object hash, while
distinct resource IDs may still carry different metadata. The logical object
key is derived as `sha256/<first two hex digits>/<digest>`. Only the digest can
select a managed original. Parsing rejects traversal, separators and alternate
key encodings.

## Import and recovery

The trusted desktop worker receives an internal create command with expected
revision 0, an absolute source path, and an idempotency key. The source path is never part of the renderer
contract or returned in a resource read. The worker's managed-object store uses
the configured per-user `resources/` root, rejects linked resource directories
and linked/nonregular import sources, and creates staging files exclusively. It
hashes the copied bytes and checks the source before and after reading. Object
paths are derived from checked hashes under that root; publication uses a hard
link that cannot replace an existing object. If equal bytes are already present,
the final object is verified and reused. Immediately before accepting metadata,
the final linked file is reverified and flushed through a writable file handle.

The resource operation records an import intent before copying. Once the digest
and size are bound, the intent cannot bind different bytes. A retry before
binding allocates a new stage and copies the then-current source, leaving any
interrupted partial stage untouched. The unbound intent has no promised digest;
the result is a new import attempt, not a replay of the earlier source bytes.
A retry after binding verifies the bound stage or final object and does not read
the source again. Missing or corrupt bytes return a retryable result and preserve
the intent for recovery. Publication can leave an unreferenced object if the
following database commit fails; it is retained. SQLite atomically commits the
accepted resource row, revision, change set, idempotency receipt and outbox
notification, then removes the intent. A repeated accepted command returns the
stored receipt without another copy.

Before acceptance, the worker retires a bound stage only after proving it is a
contained regular file with the bound digest and size. This removes the writable
hard-link alias and redundant dedup stages; an interrupted, unknown or corrupt
stage is retained. A corrupt stage proven to be a separate file cannot change a
verified final object, so the final may be accepted while that stage remains an
orphan. An unsafe stage whose identity cannot be established keeps the import
pending. Final bytes are verified and flushed again after stage retirement.

`read` returns metadata even when an original is missing. `resolve` checks the
actual managed object and distinguishes ready, missing object, corrupt object,
missing resource and retryable failure. Availability never silently changes a
resource's identity or metadata. No thumbnail generation is introduced;
thumbnails remain rebuildable cache data.

For trusted internal consumers, `open` resolves a resource ID to a verified,
bounded byte reader. Infrastructure checks the path, size and digest on the same
open file handle that supplies the bytes. Reads are capped at 1 MiB per call and
the caller closes the reader. Neither this handle nor a physical resource path
is transferred through the worker or renderer bridge.

## Persistence and retention

Schema 7 adds `resource_objects`, `resources`, `resource_revisions`,
`resource_change_sets`, `resource_import_intents`, `resource_receipts` and
`resource_outbox`. The original hash and byte length are immutable object
metadata. Resource revisions reference the object pair by foreign key, and the
current resource points to its retained revision. These constraints keep
originals needed by current or retained resource history reachable. There is no
garbage collector or permanent-delete operation. Schema 8 makes accepted
resource revisions and change sets append-only through update, delete and
conflicting-insert guards. An interrupted import may leave
a partial stage or a published but uncataloged original, which remains in place
until a later, retention-aware cleanup policy is implemented.

On this Windows runtime, Node's directory `fsync` returns `EPERM`. The stage
and final file contents are flushed, but the hard-link directory entry has no
portable flush through Node. The operation covers process interruption and
reports a missing object after restart; it does not claim that a sudden hardware
power loss cannot lose a newly published directory entry after SQLite commits.
The full backup manifest and the stronger Windows durability proof tracked by
GitHub #284 need their own validation before cleanup or a stronger power-loss
guarantee is claimed.

The additive v6-to-v7 migration uses the verified pre-upgrade database backup
and transactional rollback. The frozen v6 fixture exercises failure and same-file
retry. That database backup alone does not contain managed originals. The later
portable backup manifest in #73 must enumerate and verify every original needed
by current content and retained history; cleanup cannot run ahead of that
retention contract. Relocation of externally referenced library roots and broader
cleanup controls (GitHub #173) remain later work. No content item or note document gains a
resource link in this schema increment, and the resource import operation does
not grant a renderer, HTTP or MCP path capability.
