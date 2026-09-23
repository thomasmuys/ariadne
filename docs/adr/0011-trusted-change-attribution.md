# 0011 Trusted attribution on accepted changes

## Context

Schema 10 records an actor string and time on accepted note, resource,
container, lifecycle, and membership changes. The actor string identifies a
principal but cannot establish whether a future authenticated external caller
is a human or agent. Existing accepted rows are immutable, and resource imports
can resume after a process or session change.

## Decision

The trusted application composition supplies authorship class, principal
identity, and optional external-session reference separately from command
payloads. The local owner is a human with no external session. The current
production application service still admits only that local owner; #83 must
authenticate and bind external clients before exposing them to adapters.

Schema 11 adds authorship class and session columns to all five accepted
change-set tables. Their existing actor and time columns hold identity and
acceptance time. New writes persist these fields with current state, revision,
receipt, and notification in one transaction. Pending resource import intents
also retain the initiating trusted attribution, so a retry after restart or a
new external session cannot relabel the accepted import. Receipt principal keys
are distinct across local and external kinds, even if their IDs match. Local
keys retain their old spelling for same-key retry compatibility.

## Alternatives

Updating old change sets would violate their immutability triggers and guess
at authorship that the historical data did not record. A mutable attribution
sidecar would require a second append-only guard and cross-table consistency
rules. The additive columns keep attribution beside each accepted change.

## Consequences and migration

Existing rows and pending intents receive `unknown` authorship and no session;
their actor and time values stay unchanged. An old pending import may therefore
finish as `unknown`. Schema 10 files receive a verified backup before the
transactional schema 11 upgrade. The frozen schema 10 fixture exercises all
five accepted change families, rollback on failure, and same-file retry.
No historical authorship is inferred, and no credentials or external
authentication are introduced by this decision.
