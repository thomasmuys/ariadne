# Independently reviewed control integration

This is the proposed integration procedure for #99 and subsequent control changes. It is not an adoption receipt or permission for an issue task to merge. The coordinator owns the decision under the user's delegated authority.

## The existing deadlock

Accepted `tooling/control-changes-cli.ts` calls `assertNoControlChanges`. Any protected edit throws. The workflow extracts that program from its accepted base; replacing it in the candidate cannot change the result. The aggregate requires both `quality` and `controls` to succeed. Therefore no amount of independent review can make the old control job pass for a legitimate protected edit. Its only historic bootstrap exception targets the original empty-README commit, not #99's base.

The old function and CLI remain unchanged and their rejection tests remain. A real-Git regression replaces the candidate classifier with a no-op while running the extracted accepted classifier. The new report still identifies protected paths and the old CLI still exits nonzero. Invalid revisions, missing Git objects, extraction failures and missing report artifacts remain failures.

## Decision and alternatives

Split classification from authorization. The CI control job extracts `control-changes.ts` from accepted base and uses the small, reviewable `control-report.ts` adapter from the candidate to emit full base/head and protected paths. A successful job means classification completed; its report always says `mergeAuthorized: false`. Protected edits explicitly require additional independent control review. The aggregate still accepts exactly `quality` and `controls` with success; no failed/missing/skipped result is converted to success.

The credentialed coordinator separately recomputes the accepted-base classification and observes independent subagent reviews through actual Codex tools. It validates both exact-candidate reviews, required CI and a recorded coordinator control decision. Author-authored JSON, labels, comments, reactions, arbitrary environment flags and candidate-generated green checks cannot authorize integration. The reporting adapter/workflow itself is a protected control and receives both reviews.

Rejected alternatives: a label/environment bypass lets authors forge permission; accepting an intentionally failed required aggregate bypasses the requirement; a candidate policy approving itself moves authority into untrusted code; a new paid service/account upgrade exceeds the chosen current-account workflow. Retaining deny-all forever prevents every legitimate tooling/test/config update. The chosen split provides useful runnable evidence while retaining coordinator-owned authorization, without claiming server or credential isolation.

## Exact bootstrap adoption for #99

The prior policy requires an extra independent control review but contains no executable success path after that review. This is a real bootstrap authority gap. Neither these documents, the implementation root, nor the proposed helper can fill it. The coordinator must explicitly adopt the changed semantics for a concrete reviewed candidate before those semantics are accepted. No generic exception or blanket future exemption is created.

1. Freeze the current PR number, issue, accepted base SHA and candidate head SHA. Preserve the accepted policy/workflow and old-guard failure evidence. All unrelated quality failures must be repaired; an expected old denial is recorded separately, never relabeled successful.
2. Obtain a fresh implementation review and a distinct control-system review inside the issue task. Neither reviewer may have contributed to research/design/code/tests for the candidate. Each report names issue, PR, exact base/head, parent task, returned subagent ID, requested Astra settings, checks, findings, limitations and explicit verdict. Preserve both outside the worktree and have the coordinator inspect the actual subagent results and reports.
3. The coordinator records a decision outside Git referencing the two passing reviews, accepted prior policy revision, exact changed controls, exact reporting-adapter/workflow diff and current base/head. Its wording must explicitly adopt classification plus independent coordinator review for this candidate, acknowledge the old deny-all rule cannot pass, retain every substantive quality/review gate and accept the current-account enforcement limit. The issue author cannot write or approve this receipt on the coordinator's behalf.
4. Only after that decision, run fresh complete CI under the adopted semantics and verify its actual run/check identities and base/head linkage. Existing failed required checks remain failed evidence. Do not merge while the old semantics remain applicable, reuse stale reviews, manufacture a passing check, choose a successful run for a different SHA, or ignore any failed required job in the current run. If current base/head changes, repeat reviews and adoption for the new pair.
5. The coordinator repeats live eligibility, accepted classifier, review, pause, main/base/head and CI verification, journals merge intent and merges with expected head. It reconciles any uncertain response and checks the required push run for the returned merge SHA. A post-merge control report uses the actual previous-main classifier. Failure pauses integration; completion and archival wait for accepted results and preserved evidence.

The external decision receipt must include: repository, issue/PR, coordinator task ID, accepted policy/base/head SHAs, changed protected paths, prior guard result/evidence, exact semantics adopted, both reviewer IDs and durable report paths/verdicts, actual decision time, current-account limits and required fresh CI run/check references (recorded after the run). An incomplete receipt is not an adoption. The helper's `recordControlDecision` checks consistent fields and matching reviews; it cannot authenticate a fabricated receipt or prove the coordinator read it.

## Subsequent controls and migration

After independently verified adoption and integration, future candidates inherit accepted classification plus independent review. Recompute the protected set from their current accepted base; additionally inspect all executable control entrypoints for omissions. Changes to that classifier or adapter require the same additional independent control review and exact-candidate coordinator decision. Nested TypeScript configuration files are protected, including the actual `src/renderer`, `src/service` and `src/contracts` entrypoints planned by #3; ordinary nested content JSON is not newly classified.

Keep historical evidence, the old deny API, failed runs and external receipts. Adopt the new ledger namespace additively, without changing historical records or recreating the existing heartbeat. `policy.proposed.json` describes protocol 2; it does not silently activate candidate code. The independently recorded coordinator decision and live verification are the operational evidence.

No issue-root merge, forced merge, history rewrite, repository permission/visibility/billing change, trusted-check fabrication or direct main push is part of this procedure. If the coordinator cannot make a supported adoption decision, retain the PR and evidence and stop integration; tests alone cannot resolve the missing authority.
