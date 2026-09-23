# Relational relationships (#22)

Schema 6 adds two independent relations. `item_links` stores directional ordinary
references from source item to target item. `item_memberships` stores a project or
collection container and a member item. Both endpoints reference stable
`content_items.id` values. The pair primary keys reject duplicates, and reverse
covering indexes support incoming reads. A member can appear in several containers
and can exist outside all containers. Removing a membership leaves the item; deleting
an item with a referenced link or membership is rejected by foreign keys. Container
type triggers reject non-project/collection membership and prevent changing a used
container to an ineligible type. Neither relation claims ownership or implies trash.
Deleting an active project hides its memberships from reads and traversal while
retaining the canonical item, pair history, and other memberships for recovery.
Restoring the same project ID exposes its preserved memberships again.

`modules/relationships/index.ts` exports the relationship model and a scoped,
bounded neighborhood operation. Breadth-first traversal is deterministic and
deduplicates cycles. The reader contract requires authorization filtering before
pagination. The SQLite reader queries each of the four directions using its
forward or reverse index with an ordered seek and a row limit; its restricted
constructor filters authorized item IDs in SQL before that limit. It never loads a
whole graph. Call traversal inside `SqliteStore.readSnapshot` so all pages see one
SQLite snapshot despite concurrent WAL writes. Limits cap depth at 8, items at
200, relationships at 500, each adjacency at 32 pages of 64, and total pages at
`maxItems + 32`. An additional visible edge after a requested limit returns the
deterministic prefix with `truncated: true`. A scan that cannot finish within its
work budget returns `scan_limit` with no partial IDs, relation count or
`truncated` flag. Unauthorized roots return `unavailable`.

The concrete SQLite reader has explicit trusted-local and authorized-ID
constructors. The latter accepts a caller-validated allowlist of at most 2,000
IDs, checks the root, and filters each neighbor in SQL before pagination. A
future policy-backed caller may implement `RelationshipReader` with a different
authorization predicate, but must preserve this pre-pagination rule. Traversal
checks every returned endpoint and fails closed on a reader contract violation.
No transport exposes this read yet; application authorization remains the future
operation's responsibility. Supplying an allowlist does not itself decide who
is authorized.

`modules/relationships/infrastructure/index.ts` provides a writer bound to the
caller's existing SQLite write transaction. It owns link and membership SQL and
cannot commit independently. The membership application operation composes this
writer with authorization, expected-revision checks, idempotency, accepted
change sets, and outbox insertion. Adding or removing one pair commits all of
these together. A removal deletes the current `item_memberships` row but keeps
the `membership_heads` row with `attached = 0`; reattaching increments its
revision. The pair remains the identity throughout, so a member appears at
most once in a container. Reads and writes use the same application rules for
local UI and future agent transports. No resource originals or resource
references are introduced.

Schema 6 is additive. The frozen `fixtures/primary-sqlite/version-5.sql` records
the released prior format independently of current migration code. Upgrade takes
the normal verified v5 backup and transactional migration; failure leaves the v5
file for same-file repair and retry. Removal of this feature would retain these
tables and user relations until a separate export/retention migration is designed.
`tests/relationships.test.ts` exercises real SQLite integrity, indexes, restart,
scoping, pagination, cycles, bounded high-degree reads, concurrent snapshot
consistency and v5 failure/retry.

Schema 9 adds membership heads, accepted change sets, idempotency receipts,
and an outbox. A frozen version 8 fixture proves existing pairs become
revision-1 attached heads while current membership rows stay unchanged. Its
verified backup and transactional upgrade support same-file retry after an
injected failure. Existing container content receives no fabricated creation
history; new project and collection creation writes one revision-1 snapshot and
change set. A future removal of membership operations must retain these rows
until a separate history and retention migration is designed.
