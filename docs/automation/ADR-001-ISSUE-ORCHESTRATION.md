# ADR 001: Issue roots, coordinator receipts and control classification

Status: proposed by #99; operational adoption requires the separate exact-candidate coordinator record described in [CONTROL-INTEGRATION.md](CONTROL-INTEGRATION.md).

## Context

The user requested one persistent issue task with delegated Astra subagents and coordinator-adjustable parallel work. An existing 15-minute heartbeat and schema-1 external ledger already coordinate work. The current private account lacks server-enforced gates and credential isolation. The accepted control guard rejects every protected update, including this protocol change, with no success path after independent review.

## Decision

Keep the Codex coordinator as the only scheduler/merge actor. Issue roots delegate all substantive work and both ordinary/control review to distinct subagents. Implement small synchronous receipt/validation functions and cooperative atomic ledger updates; no new dispatcher, API adapter, database or scheduler. Preserve the existing ledger envelope and journal prior protocol snapshots.

Separate accepted-base control classification from independently observed coordinator authorization. Retain the old deny API and all quality requirements. A report is never merge authorization. The coordinator must separately adopt the concrete reviewed #99 semantics, then inspect fresh complete CI before integration.

## Alternatives

Separate review tasks duplicate task lifecycle and conflict with the requested topology. A new scheduler/store expands maintenance without a demonstrated need. Author-supplied override files, labels or green checks cannot establish independent authorization. Requiring a paid account or external attestation service violates the selected current-account scope. Keeping unconditional rejection forever blocks legitimate control maintenance.

## Consequences and migration

One issue claim and canonical task survive repairs and uncertain external effects. Prior review rounds and merge/recovery evidence are retained. Concurrency can respond to actual dependencies and file ownership; integration remains serialized through post-merge verification.

The coordinator still must collect genuine live observations and inspect reports; helper inputs are structurally validated records, not authenticated identities. Same-user files and PR workflows provide no security isolation. Unknown state, ambiguous effects, missing checks and unresolved findings stop progress. The proposed CI semantics cannot authorize their own bootstrap adoption.

Adopt protocol 2 additively in the external ledger after review; preserve legacy fields, historical evidence and the existing heartbeat. There is no product schema, user-content, resource, catalogue or Life Atlas migration. Future credential-isolated/server enforcement can replace observation ports after separate review; these local helpers do not claim it already exists.
