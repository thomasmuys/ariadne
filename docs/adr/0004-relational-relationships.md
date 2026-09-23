# ADR 0004: Separate ordinary links and membership

## Context

Items have stable IDs and can be referenced or shared by projects and collections.
A prose reference must not create ownership, and a graph-wide read is unsuitable
for a local workspace with potentially dense and cyclic links.

## Decision

Add separate directional link and container-membership tables in schema 6 with
foreign keys, pair uniqueness and both directional indexes. The relationship
module owns writes through a transaction-bound adapter and offers bounded,
snapshot-consistent neighborhood reads. Its SQLite reader has explicit local and
authorized-ID modes; the latter filters adjacency in SQL before pagination.

## Alternatives

One generic edge table would blur membership and reference semantics and make
container type integrity harder to enforce. A graph database adds another
durable store and migration surface without a demonstrated need. A recursive SQL
query would be harder to cap and authorize one neighborhood step at a time.

## Consequences and migration

The additive v5-to-v6 upgrade keeps existing items and note history unchanged,
with the normal verified pre-upgrade snapshot and transactional rollback. A
future mutation operation must provide authorization, revision/history and
notification behavior around the module writer. A future policy-backed reader must
filter adjacency before pagination. Relationships remain durable user data
if presentation is removed; no implicit item deletion follows membership removal.
