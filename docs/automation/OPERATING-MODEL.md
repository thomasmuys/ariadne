# Development operating model

Selected by the user on 16 September 2026 for the next explicitly started delivery run. Current preparation updates documentation; it does not start feature work or activate a goal. The previous scheduled task has been removed.

## One task, one project manager

Use one persistent Codex task for the project. Its main agent is a pure orchestrator and project manager: select work, maintain GitHub issues and dependencies, delegate, inspect actual results, coordinate shared contracts, and serialize integration. Delegate substantive investigation, design, implementation, testing, review and fixes to subagents. Do not create per-issue Codex tasks or separate review tasks.

Every new work subagent uses explicitly selected `gpt-6-astra` with **Medium** reasoning. Use a bounded context fork when required for a settings override. Record returned agent IDs and requested settings; configuration is not independent runtime attestation. Do not silently substitute another model or effort. Preserve historical settings and receipts.

Before dispatch, read current main, live acceptance criteria, real blockers and existing work. Reconcile uncertain actions before retrying. Keep a compact checkpoint outside Git: issue/catalogue ID, agent roles/IDs, worktree/branch, PR/base/head, review verdict, CI/evidence, blocker and next action. GitHub records scope and follow-ups; the checkpoint records coordination. Neither invents approval.

## Select and parallelize work

Use the [First execution order](../ideation/2026-09-14/EXECUTION-ORDER.md) for initial sequencing, then follow live dependencies across the full First/Next/Explore GitHub backlog and newly created actionable follow-up issues. Preserve the full roadmap and catalogue IDs; speculative catalogue ideas without an actionable issue are not automatically implementation work. The project manager may create, split, deduplicate and reprioritize issues, maintain dependencies and the board, and choose reversible defaults without repeated permission. Prefer work that unlocks useful delivery; a closed issue alone does not prove its dependency is fulfilled.

Run independent ready issues in parallel when files, contracts and runtime resources can be isolated. Give each issue an isolated worktree and `codex/` branch from current accepted main, with clear shared-contract ownership. Adjust concurrency to actual conflicts and resources. Avoid speculative advisor teams and duplicate claims. Merge one candidate at a time and finish its post-merge verification before the next merge.

## Implementation, review, fix

1. An implementation agent completes assigned acceptance and meaningful checks, inspects its diff, and reports branch/PR, candidate identity and evidence. Start review when the candidate is stable and focused local checks are ready; required hosted CI may run concurrently. Merge waits for both review and successful required CI. The reviewer may identify pending CI explicitly; unchanged CI completion does not require another full review, and the project manager verifies the actual results.
2. One independent review agent reviews the complete candidate, including controls, acceptance, tests and consequential failure paths. It must be distinct from every contributor. Record actual base/head, checked evidence, findings, limitations and explicit pass, changes-requested or incomplete verdict. Silence and idle status are never approval.
3. For concrete **P0/P1** defects, dispatch a distinct fix agent in the same issue worktree. The original independent reviewer may recheck the changed candidate. Repeat review/fix only for P0/P1; retain earlier results and bind the latest verdict to the actual revision. Stop a lane with a concrete blocker when repeated attempts make no progress.
4. Every actionable P2/P3 or other noncritical finding becomes a linked, prioritized GitHub follow-up, or links to an existing equivalent issue. Include trigger, consequence, evidence and acceptance criteria. These findings do not start another review/fix cycle or block the parent PR, but their actionable follow-up issues remain in the goal backlog until completed. Preferences without a concrete problem need not become work.

Severity does not excuse unfinished work: failed required CI/build checks or incomplete assigned acceptance return to implementation/completion and remain unfulfilled regardless of severity. Do not relabel a failure to pass, silently drop a requirement or close the issue as fulfilled. The project manager may explicitly split scope into independently useful deliverables with linked remaining requirements; record that decision visibly. Ordinary new polish goes to the backlog.

Contributors cannot review their own work. A changed candidate invalidates its old verdict. Necessary verification of completed acceptance or repaired CI is not another round of noncritical polish. Reuse unchanged source/artifact-bound evidence; rerun affected checks and required CI. Use focused development checks and complete required verification at integration.

## Integrate and continue

The project manager checks live issue/dependency state, exact current main/base/head, actual independent review and current successful required checks before merging pinned to expected head. Protected changes also receive the candidate decision in [control integration](CONTROL-INTEGRATION.md). No required failure, missing evidence or unresolved P0/P1 can be bypassed.

After merging, reconcile the merge SHA, required push checks and acceptance. Complete the issue only when these pass. Preserve diagnostics on failure, stop dependent dispatch and further integration, and assign a bounded repair with independent review. Reconcile uncertain merge responses before retrying. Keep prior failures separate from later successes.

Report meaningful progress, blockers and milestones concisely. Wait on active agents using completion tools; do not use timed nudges, a heartbeat or a 15-minute polling loop. Save the checkpoint before compaction or interruption; compare it with live state on resumption. Complete the goal only after a fresh live check confirms no remaining actionable open Ariadne issues, no unmerged delivery PRs, no active issue work and no unresolved verification. Duplicate, superseded or no-code issues may close with a documented disposition; never close unfinished work to meet the goal. Blocked work keeps the goal incomplete. Explain actual external blockers and follow the goal tools' status rules; a pause, exhausted budget or blocker is not successful completion. Honor user direction and do not repeat routine approval requests.

## Existing capabilities and history

Legacy `tooling/orchestration.ts` and ledger helpers encode per-issue tasks and old registration rules. They remain tested reference code, not a background dispatcher, and are not used for new single-task dispatch. Leave external ledgers and merge/recovery evidence intact. No runtime, controller, CI or live-ledger migration is part of this cleanup.

The account uses coordinator-observed verification, not server-enforced protection or isolated merge credentials. Keep real review, check and recovery requirements. The [historical protocol](historical/2026-09-15/README.md) explains earlier decisions; it must not reinstate obsolete topology or the removed schedule. Use the [prepared goal and prompt](GOAL-PROMPT.md) when the user starts delivery.
