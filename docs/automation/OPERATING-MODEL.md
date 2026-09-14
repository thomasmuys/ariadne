# Ariadne development operating model

Protocol 2 implements the user's 14 September 2026 direction in [#99](https://github.com/thomasmuys/ariadne/issues/99). The coordinator remains the scheduler and merge actor. This repository supplies reusable receipt and validation helpers, not a second scheduler. Product catalogue IDs and the published First snapshot are unchanged.

## One issue task, delegated work

The coordinator creates one persistent issue task in an isolated worktree from accepted main. Its root orchestrates implementation, review, repair and integration. All research, design, coding, testing and reviews run in explicitly selected GPT-6 Astra subagents. Use high effort for implementation and xhigh for architecture/review, adjusted to risk. Record requested settings and returned subagent IDs; these records do not attest the runtime independently.

Register every contributor, including research/design/testing agents. Fresh reviewers must differ from all contributors and each other. Ordinary review and the additional control-system review occur inside the same issue task, never separate review tasks. Freeze the exact issue/PR/base/head and protected-file set before registering reviewers. Changed base, head, controls, new contributors or repair invalidate the review round. Retain earlier results. Silence, idle status and interrupted/incomplete reviews never pass.

The user delegates product, design, technical and scheduling choices. Choose reversible defaults and document material consequences without repeated routine approval. Escalate an actual scope boundary, unavailable capability, exhausted retry budget or irreconcilable evidence. Do not change billing, visibility, permissions, credentials or model family to evade a limit.

Plan ahead across the enrolled First backlog plus explicitly enrolled infrastructure #99. Only native hard blockers are dependencies; a closed issue alone does not prove fulfillment. Verify accepted implementation/decision evidence. Independent ready issues may proceed together, assigning shared files/contracts before edits. Initial capacity is three issue tasks; the coordinator can adjust it to workload, conflicts, usage and machine availability. There is no daily issue cap or global one-review cap. Merges and post-merge verification remain serialized.

Issue roots notify the coordinator only for a ready candidate, material dependency/contract change, actionable blockage or completion. No routine nudges or duplicate dispatches. Keep the coordinator open; archive issue tasks only after verified completion.

## Existing heartbeat and ledger

Reuse heartbeat `ariadne-bootstrap-coordinator`, every 15 minutes, attached to coordinator `01a08bb4-7674-7f21-bc34-f9c5f2459254`. Its existing protocol-2 prompt already describes topology, quiet notifications, merge ownership and current-account limits. No new automation is needed. Local operation requires the machine/app to be available.

The external ledger is `%LOCALAPPDATA%/AriadneDevelopment/controller/state.json`. Retain schema-1 `implementation`, `reviewTasks`, `mainConsolidation`, `issueTasks`, `operatingProtocol` and archived evidence. Helpers add a version-2 `orchestration` namespace and append-only `orchestrationJournal`. Each entry retains the previous namespace so interrupted-action and receipt history remains recoverable. Operational state and actual review/adoption receipts stay outside Git.

`tooling/orchestration-ledger.ts` provides:

- `readLedger`: reject unknown schemas or malformed protocol state, read document/content digest and reject destinations inside Git worktrees. `parseProtocol` decodes the versioned namespace on subsequent heartbeats; it does not authenticate its contents.
- `importPendingClaims`: one-time additive import of enrolled existing issue tasks, including pending client identities. Duplicate claims or existing protocol adoption require reconciliation. Legacy completed/archived words require receipt reconciliation, never redispatch.
- `saveProtocol`: cooperative exclusive lock, content comparison, flushed temporary write and atomic replacement, preserving every legacy field. A stale read/competing heartbeat fails without replacing the winner. An orphaned lock is never stolen by expiry.

After a crash, reconcile GitHub/Codex observations before releasing an orphaned lock or retrying an external action. This lock only coordinates compliant writers; same-user processes have no credential isolation. Atomic replacement and a flushed file support process-interruption recovery, not power-loss-proof storage on every filesystem. Preserve backups/evidence before manual recovery. Stop on malformed state; typed helpers do not authenticate arbitrary deserialized objects.

Do not bulk replace the live ledger from this PR. The coordinator reviews the additive import against its current inventory, adopts it once using the digest it just read, and journals adoption. Existing heartbeat and `operatingProtocol.version = 2` are setup observations; they do not prove a complete live integration cycle for the helpers.

## Coordinator invocation sequence

Use exports from `tooling/orchestration.ts` in an independently accepted checkout. These synchronous bookkeeping functions call no GitHub/Codex APIs and cannot start tasks or merge. The coordinator calls external tools and persists transitions before the next external action. Do not execute candidate scripts with merge credentials or load proposed helpers as accepted policy.

1. Read accepted configuration, pause, enrollment and live blockers. Reconcile existing claims first. Persist `claimIssue` before creation: replay of the same token is idempotent; another token cannot claim the issue. An empty inventory or crash never authorizes another create.
2. Register client identity and reconcile canonical ID with `reconcileTask`. Ambiguous matches need attention. Never pass a client ID to tools requiring a canonical ID. Preserve uncertain claims until actual reconciliation.
3. Register contributors, freeze `setCandidate`, register fresh reviewers and observe their actual subagent results. Preserve reports, then `recordReview`. Author JSON is a proposal, not provenance. The coordinator checks IDs, parent issue task, requested settings, findings, limitations, acceptance evidence and tests itself.
4. `recordInterruption` retains the task and bounds transient retries (initially two) and repair rounds (initially three). `resolveInterruption` requires resolved remaining work and forces fresh review. Exhausted budgets need an explicit documented coordinator limit adjustment. Re-observing a task cannot clear exhaustion. Check global pause before dispatch and merge.
5. Recompute protected paths with the classifier extracted from accepted base, not an author's list. For controls, obtain two distinct independent reviews and record the exact coordinator decision under [CONTROL-INTEGRATION.md](CONTROL-INTEGRATION.md). The helper records authority already exercised; it creates none.
6. Gather fresh live issue/dependency, PR, main, check-run and subagent observations. `prepareMerge` checks base/head, acceptance evidence, no active agents/follow-up, CI, review round, control decision, pause and serialized integration. Persist unique merge intent before the coordinator calls merge pinned to expected head. Re-read main immediately before that call; no force/admin bypass.
7. `observeMerge` retains uncertain intent; never blindly repeat a merge. An authoritative still-open observation for the same candidate returns to the gate with a bounded retry; a confirmed exact merge records its SHA. Unexpected head/base fails. Required push checks for that merge SHA precede `completeIssue`. Missing/failed results pause dispatch and integration. Preserve diagnostics; repair/revert through the same review path.
8. `archiveIssue` requires completed acceptance, durable evidence, no active agents and no pending follow-up. Journal archival intent while retaining the complete state, invoke `set_thread_archived`, then call `archiveIssue` after observing the successful receipt. An uncertain response leaves the state complete for reconciliation. Never delete tasks, branches, worktrees, recovery files or reports as cleanup. Keep the coordinator open.

Pure helpers check supplied facts and consistency. The caller owns trusted collection, actual repository/PR enrollment, liveness and inspection of reports. Anyone able to construct JavaScript objects or edit same-user files can forge structural input; it is not an authenticated attestation. Unit tests do not prove the live coordinator executed this sequence.

For a persistent post-merge defect, `beginPostMergeRepair` explicitly opens a repair lane in the same issue/task after preserving diagnostics and reconciling active agents. It requires observed main to equal the failed merge SHA and an available repair budget. It retains the failed merge in `mergeHistory`, every failed/successful push observation in `postMergeChecks`, and previous reviewer reports; it invalidates candidate/review round/control decision. A new repair PR/head must start from that observed main. Unexplained main movement stops recovery for reconciliation.

The typed recovery incident keeps unrelated dispatch and integration paused. Only its own repair can reach `prepareMerge`, with fresh exact-base/head reviews, coordinator control decision when required, successful current PR CI and all ordinary gates. An additional manual pause also blocks that lane. `pause(null)` removes a manual hold but retains the incident pause; it never marks failed checks successful. Completion resumes the incident only after the repair's exact merge/push checks and acceptance pass, retaining any later manual pause. Another failed repair retains its receipts and requires another bounded explicit repair transition. Archival remains unavailable before verified completion.

## Verification and current limits

Use existing pinned `npm ci --ignore-scripts` and `npm run quality`; no new dependency, scheduler or package command. New tests run through existing coverage and tooling remains included. They exercise duplicate claims/writes, uncertain identities, stale reviews/base/head, contributor/reviewer equality, incomplete CI, producers, controls, merge uncertainty, post-merge failure, interruption, premature archival, unknown schemas and retained history.

Required observed jobs are `Quality (ubuntu-latest)`, `Quality (windows-latest)`, `Accepted control policy` and `ariadne/ci` from the inspected `.github/workflows/quality.yml` run and observed GitHub Actions app (`15368`). Validate successful completion for the actual candidate and inspect run/event/base linkage. Reject missing/ambiguous duplicates; identify the current complete run rather than choosing favorable results from conflicting runs. The aggregate still requires exactly `quality` + `controls` success.

This private account uses coordinator-enforced verification. GitHub protections and isolated check/merge credentials are unavailable; no billing change is required by protocol 2. Workflows/check names alone are not authorization. `ariadne/review`, `ariadne/policy`, signed attestations, an autonomous deterministic dispatcher and server-enforced protections are not implemented. Before adopting the reporting workflow, follow [CONTROL-INTEGRATION.md](CONTROL-INTEGRATION.md): the candidate cannot approve its own semantics, and the accepted guard remains binding until independent coordinator adoption.

The earlier separate-review-task topology, fixed global review/daily-start limits and required account upgrade are superseded. Architecture, data, quality, independent review, no-failure-bypass, exact-revision integration, recovery and preservation requirements remain in force. Historical B01 evidence is retained.
